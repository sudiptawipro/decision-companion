// Gemini client. Used only for language tasks: understanding the decision description,
// reading pages for the person's criteria, and writing the recommendation text.
// Every caller has a non-AI fallback, so a missing or failing key never blocks the person.
import { CONFIG, PLACEHOLDER_KEY } from "../config.js";

// When no model is typed in Settings, the extension asks Google which models this key can use
// and picks a fast one (a "flash-lite" model first). If a model times out or isn't available,
// it moves on to the next one and remembers what worked.
// An optional, git-ignored config.local.js can hold a private key so config.js stays a placeholder.
let localConfigPromise = null;
function loadLocalConfig() {
  if (!localConfigPromise) {
    localConfigPromise = import("../config.local.js").then((m) => m.CONFIG_LOCAL || {}).catch(() => ({}));
  }
  return localConfigPromise;
}

export async function getAiConfig() {
  const { settings = {}, resolvedModel } = await chrome.storage.local.get(["settings", "resolvedModel"]);
  const local = await loadLocalConfig();
  const pick = (v) => (v && v !== PLACEHOLDER_KEY ? String(v).trim() : "");
  const fileKey = pick(local.GEMINI_API_KEY) || pick(CONFIG.GEMINI_API_KEY);
  const key = (settings.geminiApiKey || "").trim() || fileKey;
  const typed = (settings.geminiModel || "").trim();
  const auto = !typed;
  const model = typed || (resolvedModel && resolvedModel.model) || CONFIG.GEMINI_MODEL;
  return { key, model, auto, enabled: !!key && settings.aiEnabled !== false, source: settings.geminiApiKey ? "settings" : fileKey ? "config.js" : null };
}

export class AiUnavailable extends Error {}

const BASE = CONFIG.GEMINI_ENDPOINT; // .../v1beta/models

// Lists models this key can call. Fast, and also proves the key works.
export async function listModels(key, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: ctrl.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Gemini returned ${res.status}${body.error && body.error.message ? ": " + body.error.message : ""}`);
    return (body.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
  } catch (e) {
    if (e.name === "AbortError") throw new Error("Couldn't reach Gemini within 10 seconds. Check your internet connection or any VPN/firewall.");
    throw e;
  } finally { clearTimeout(timer); }
}

// Fastest suitable models first: flash-lite, then flash. Skips preview, experimental, image, audio and live models.
export function rankModels(names) {
  const ok = names.filter((n) => /^gemini-.*flash/.test(n) && !/(preview|exp|image|tts|audio|live|thinking|embedding|8b)/.test(n));
  const ver = (n) => { const m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  const score = (n) => (/lite/.test(n) ? 1000 : 0) + (/-latest$/.test(n) ? 50 : 0) + ver(n) * 10 - (/-\d{3}$/.test(n) ? 1 : 0);
  return ok.sort((a, b) => score(b) - score(a));
}

async function candidateModels(cfg) {
  if (!cfg.auto) return [cfg.model];
  const { modelCandidates } = await chrome.storage.local.get("modelCandidates");
  if (modelCandidates && modelCandidates.list && modelCandidates.list.length && Date.now() - modelCandidates.at < 7 * 864e5) {
    const bad = modelCandidates.bad || [];
    const first = bad.includes(cfg.model) ? [] : [cfg.model];
    return [...first, ...modelCandidates.list.filter((m) => m !== cfg.model)].slice(0, 4);
  }
  const list = rankModels(await listModels(cfg.key));
  if (!list.length) return [cfg.model];
  await chrome.storage.local.set({ modelCandidates: { list, at: Date.now() }, resolvedModel: { model: list[0], at: Date.now() } });
  return list.slice(0, 4);
}

// Speed: recent Gemini models "think" before answering by default, which adds seconds to every
// call. These tasks are simple, so thinking is turned down as far as the model allows. Models
// differ in which setting they accept, so we try them in order and remember what was accepted.
const THINKING_MODES = [{ thinkingLevel: "minimal" }, { thinkingLevel: "low" }, { thinkingBudget: 0 }, null];
const thinkingModeByModel = {};

// Recent call timings and errors, shown in Settings to help diagnose problems.
export const aiTimings = [];
function recordTiming(task, ms, ok, error, model) {
  aiTimings.unshift({ task, ms: Math.round(ms), ok, at: Date.now(), model, error: error ? String(error).slice(0, 200) : null });
  aiTimings.length = Math.min(aiTimings.length, 8);
  console.info(`[Decision Companion] Gemini ${task} (${model}): ${Math.round(ms)} ms${ok ? "" : " failed: " + error}`);
}

async function callOnce(key, model, prompt, signal) {
  if (thinkingModeByModel[model] === undefined) {
    const { thinkingModes = {} } = await chrome.storage.local.get("thinkingModes");
    if (thinkingModes[model] !== undefined) thinkingModeByModel[model] = thinkingModes[model];
  }
  let i = thinkingModeByModel[model] ?? 0, res;
  for (; i < THINKING_MODES.length; i++) {
    const generationConfig = { responseMimeType: "application/json", temperature: 0.2 };
    if (THINKING_MODES[i]) generationConfig.thinkingConfig = THINKING_MODES[i];
    res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
      signal
    });
    if (res.status !== 400 || THINKING_MODES[i] === null) break;
    const body = await res.clone().text();
    if (!/think/i.test(body)) break; // a 400 about something else: report it
  }
  const idx = Math.min(i, THINKING_MODES.length - 1);
  if (res.ok && thinkingModeByModel[model] !== idx) {
    thinkingModeByModel[model] = idx;
    const { thinkingModes = {} } = await chrome.storage.local.get("thinkingModes");
    chrome.storage.local.set({ thinkingModes: { ...thinkingModes, [model]: idx } });
  }
  if (!res.ok) {
    let msg = `Gemini returned ${res.status}`;
    try { const j = await res.json(); if (j.error && j.error.message) msg += `: ${j.error.message}`; } catch (e) { /* ignore */ }
    const err = new Error(msg); err.status = res.status; throw err;
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
  if (!text) throw new Error("Gemini returned an empty answer");
  return JSON.parse(text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim());
}

export async function generateJSON(prompt, { timeoutMs = 30000, task = "call" } = {}) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) throw new AiUnavailable("No Gemini API key set");
  let models;
  try { models = await candidateModels(cfg); } catch (e) { recordTiming(task, 0, false, e.message, "-"); throw e; }
  let lastErr;
  for (let m = 0; m < models.length; m++) {
    const model = models[m];
    const ctrl = new AbortController();
    // The first model gets the full time; fallbacks get less so the person isn't kept waiting.
    const timer = setTimeout(() => ctrl.abort(), m === 0 ? timeoutMs : Math.min(timeoutMs, 20000));
    const t0 = performance.now();
    try {
      const out = await callOnce(cfg.key, model, prompt, ctrl.signal);
      recordTiming(task, performance.now() - t0, true, null, model);
      if (cfg.auto && m > 0) await chrome.storage.local.set({ resolvedModel: { model, at: Date.now() } });
      return out;
    } catch (e) {
      const msg = e.name === "AbortError" ? `${model} took more than ${Math.round((m === 0 ? timeoutMs : Math.min(timeoutMs, 20000)) / 1000)}s to answer` : e.message;
      recordTiming(task, performance.now() - t0, false, msg, model);
      lastErr = new Error(msg);
      // Only move to another model for problems that another model could fix.
      const retryable = e.name === "AbortError" || e.status === 404 || e.status === 429 || e.status >= 500 || (e.status === 400 && /model/i.test(e.message));
      if (!cfg.auto || !retryable) break;
      // Remember that this model misbehaved so it is tried last from now on.
      const { modelCandidates } = await chrome.storage.local.get("modelCandidates");
      if (modelCandidates && modelCandidates.list) {
        const bad = [...new Set([...(modelCandidates.bad || []), model])];
        const list = [...modelCandidates.list.filter((x) => !bad.includes(x)), ...modelCandidates.list.filter((x) => bad.includes(x))];
        await chrome.storage.local.set({ modelCandidates: { ...modelCandidates, list, bad } });
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

// Step-by-step check used by Settings. Returns a short report the person can act on.
export async function testConnection() {
  const cfg = await getAiConfig();
  if (!cfg.enabled) return { ok: false, message: "No key set." };
  let names;
  try { names = await listModels(cfg.key); }
  catch (e) { return { ok: false, message: `The key didn't work: ${e.message}` }; }
  if (cfg.auto) {
    let ranked = rankModels(names);
    // Keep a model that already worked at the front, and models that failed at the back.
    const { resolvedModel, modelCandidates } = await chrome.storage.local.get(["resolvedModel", "modelCandidates"]);
    const bad = (modelCandidates && modelCandidates.bad) || [];
    ranked = [...ranked.filter((m) => !bad.includes(m)), ...ranked.filter((m) => bad.includes(m))];
    if (resolvedModel && ranked.includes(resolvedModel.model)) ranked = [resolvedModel.model, ...ranked.filter((m) => m !== resolvedModel.model)];
    if (ranked.length) await chrome.storage.local.set({ modelCandidates: { list: ranked, bad, at: Date.now() }, resolvedModel: { model: ranked[0], at: Date.now() } });
  } else if (!names.includes(cfg.model)) {
    return { ok: false, message: `The key works, but the model "${cfg.model}" isn't available to it. Clear the Model field to let the extension pick one automatically.` };
  }
  const t0 = performance.now();
  try {
    const r = await generateJSON('Reply with this exact JSON: {"ok": true}', { timeoutMs: 20000, task: "test" });
    const { model } = await getAiConfig();
    return { ok: r && r.ok === true, message: `Connection works. Using ${model}; answered in ${((performance.now() - t0) / 1000).toFixed(1)}s.` };
  } catch (e) {
    return { ok: false, message: `The key works, but Gemini didn't answer: ${e.message}` };
  }
}

// ---- Task prompts ------------------------------------------------------------------

export function promptUnderstandDecision(description) {
  return `You help a person in India set up a decision (often, but not always, a purchase). Read their description and return JSON only.

Description: """${description.slice(0, 1500)}"""

Return:
{
  "title": short title for the decision, max 6 words, e.g. "Choosing a college laptop",
  "category": "laptop" if they are choosing a laptop/notebook/MacBook, otherwise "general",
  "budgetMax": maximum budget in rupees as a number if stated (convert "70k" to 70000, "1.2 lakh" to 120000), else null,
  "uses": for laptops only, any of ["office","student","programming","creative","gaming","travel"] that the description clearly states, else [],
  "mustHaves": for laptops only, any of ["battery","light","bigscreen","gpu","windows","mac"] clearly stated, else [],
  "priceRelevant": true if the options will have a price the person pays, else false,
  "questions": up to 3 short follow-up questions ONLY for important information that is missing (do not ask about anything already stated). For laptops, use only ids "budget", "uses", "mustHaves". For anything else, use id "budget" for a budget question (only if price is relevant and no budget was given), and ids "q1", "q2", "q3" for questions about the person's situation or preferences that would change what matters in this choice. Each item: {"id": string, "text": the question}
}

This can be ANY decision: a phone, a school, a flat to rent, a holiday, a job offer, a health insurance plan.`;
}

export function promptExtractLaptop(raw) {
  const specs = (raw.specs || []).slice(0, 60).map((s) => `${s.key}: ${s.value}`).join("\n");
  return `Extract laptop specifications from this product page. Use ONLY information present in the text. If something is not stated, use null. Do not guess. Return JSON only.

Product name: ${raw.name ? raw.name.text : raw.docTitle}
Spec rows:
${specs || "(none)"}
Feature bullets:
${(raw.bullets || []).join("\n").slice(0, 2000) || "(none)"}
Page text (truncated):
${(raw.text || "").slice(0, 5000)}

Return:
{"price_inr": number|null, "cpu": string|null, "ram_gb": number|null, "storage_gb": number|null, "gpu": string|null, "display_inches": number|null, "weight_kg": number|null, "battery_hours": number|null, "os": string|null, "rating_out_of_5": number|null}`;
}

export function promptRecommendation(decision, facts) {
  return `You write the explanation for a purchase recommendation inside a browser extension. The ranking below was computed by a fixed weighted-scoring formula from the person's own priorities. Do NOT change the ranking, do NOT invent specifications, prices or reviews, and only use the data given. If something important is missing from the data, say it is not verified. Use plain, friendly English, short sentences, no emoji, no markdown.

Decision: ${decision.title}
What the person said: """${(decision.description || "").slice(0, 800)}"""
Budget: ${decision.budgetMax ? "Rs " + decision.budgetMax : "not set"}

Scored data (JSON):
${JSON.stringify(facts).slice(0, 12000)}

Return JSON:
{
  "summary": 2-3 sentences naming the top option and the main reason, in terms of the person's priorities,
  "reasons": up to 3 short bullet strings on why the top option ranks first,
  "tradeoffs": up to 3 short bullet strings on what the person gives up versus the runner-up,
  "checkBeforeBuying": up to 3 short bullet strings of things to verify on the store page (for example missing or inferred data)
}`;
}

// The most recent failure, if the latest call failed. Used to explain blank fields in the panel.
export function lastAiFailure() {
  const t = aiTimings[0];
  return t && !t.ok ? t : null;
}
