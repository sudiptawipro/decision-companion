import { extractPage } from "./lib/extract.js";
import { normalize, looksLikeLaptop, attrDefs, displayFor, parseValue, missingCore, confidenceOf, shorten, fmtINR } from "./lib/attributes.js";
import { evaluate, explain, bestPerCriterion, laptopCriteriaFrom, generalCriteriaFrom, LAPTOP_CRITERIA, WEIGHT_LABELS, USES, MUST_HAVES } from "./lib/scoring.js";
import { localUnderstand, parseBudget, USE_OPTIONS, MUST_OPTIONS } from "./lib/setup.js";
import { aiTimings, lastAiFailure, getAiConfig, generateJSON, testConnection, promptUnderstandDecision, promptExtractLaptop, promptRecommendation, AiUnavailable } from "./lib/gemini.js";
import { CONFIG } from "./config.js";
import { localFitCheck, aiFitWarnings, pageTopics, topicsOf, TOPICS } from "./lib/fit.js";
import { presetsFor, mergeSuggestions, normalizeCriterion } from "./lib/presets.js";
import { compactPage, promptCriteria, promptExtractGeneral, applyExtraction, displayAiValue } from "./lib/general.js";
import { icon } from "./lib/icons.js";
import { priceCheckApplies, checkOtherStores, bestSameOffer, storeOfHost, STORES, CACHE_MS } from "./lib/pricecheck.js";
import { hotelApplies, checkHotelSites, hotelSiteOf, HOTEL_TARGETS } from "./lib/hotelcheck.js";
import { flightApplies, checkFlightSites, flightSiteOf, FLIGHT_SITES } from "./lib/flightcheck.js";

const app = document.getElementById("app");
const S = {
  decision: null,
  archive: [],
  settings: {},
  ai: { enabled: false },
  screen: "main",          // main | settings | archive
  view: "options",         // options | compare | priorities | decide
  pending: null,           // { option, raw, editing, duplicateOf }
  editing: null,           // option id being edited
  setupDraft: null,        // answers while in setup
  busy: {},
  menu: false,
  settingsMsg: "",
  offersOpen: {},          // option id -> store offers list expanded
  openCards: {},           // option id -> card expanded on the Options tab (not saved)
  quick: null,             // standalone price check: { option }
  priceBusy: {}            // option id -> { storeId: status } while a price check runs
};

// ---------- utilities ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = (p) => p + "_" + Math.random().toString(36).slice(2, 10);
const PROV_LABEL = { verified: "Page", inferred: "Inferred", ai: "AI", user: "You", store: "Store search" };
const PROV_HELP = { verified: "Read directly from the store page", inferred: "Worked out by the extension, not stated directly", ai: "Filled in by Gemini from the page text; check it", user: "Entered or edited by you", store: "Listed price from another store's search results, picked by you" };
const PROV_ICON = { verified: "check", inferred: "dashed", ai: "spark", user: "user", store: "search" };
const prov = (p, src) => (p ? `<span class="prov ${p}" title="${esc((PROV_HELP[p] || "") + (src ? " — " + src : ""))}">${icon(PROV_ICON[p] || "dashed")}<span class="sr">${PROV_LABEL[p] || p}</span></span>` : "");
const themeBtn = () => { const dark = !!(window.DCTheme && window.DCTheme.isDark()); return `<button class="icon" data-act="theme" aria-label="Switch to ${dark ? "light" : "dark"} theme" title="Switch to ${dark ? "light" : "dark"} theme">${icon(dark ? "sun" : "moon")}</button>`; };
const timeAgo = (iso) => {
  const d = (Date.now() - new Date(iso).getTime()) / 60000;
  if (d < 1) return "just now"; if (d < 60) return `${Math.round(d)} min ago`; if (d < 1440) return `${Math.round(d / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};
let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
async function save() {
  await chrome.storage.local.set({ activeDecision: S.decision, archive: S.archive });
}
function signature(d) {
  return JSON.stringify([d.budgetMax, d.osPreference, d.criteria.map((c) => [c.id, c.weight]), d.options.map((o) => [o.id, o.attrs, o.manualScores])]);
}

// ---------- boot ----------
async function boot() {
  const data = await chrome.storage.local.get(["activeDecision", "archive", "settings", "pendingCapture"]);
  S.decision = data.activeDecision || null;
  S.archive = data.archive || [];
  S.settings = data.settings || {};
  S.ai = await getAiConfig();
  if (data.pendingCapture && Date.now() - data.pendingCapture.at < 60000) await handleCaptureResult(data.pendingCapture);
  render();
  upgradeManualCriteria();
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local") return;
    if (changes.pendingCapture && changes.pendingCapture.newValue) {
      await handleCaptureResult(changes.pendingCapture.newValue);
      render();
    }
  });
}

// ---------- capture ----------
async function captureActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return { status: "error", error: "No active tab" };
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPage });
    return { status: "ok", raw: res.result };
  } catch (e) {
    const m = String(e.message || e);
    if (/chrome:\/\/|chrome-extension:\/\/|webstore|extensions gallery|edge:\/\//i.test(m)) return { status: "error", error: "Chrome doesn't let extensions read this kind of page." };
    if (/cannot access|permission|host/i.test(m)) {
      // Not one of the four stores and site access hasn't been allowed yet: ask once.
      const granted = await chrome.permissions.contains({ origins: ["https://*/*", "http://*/*"] }).catch(() => false);
      if (!granted) return { status: "needs-access" };
      return { status: "error", error: "Chrome blocked reading this page. Right-click the page and choose \"Add this page to my decision\", or press Alt+Shift+D." };
    }
    return { status: "error", error: m };
  }
}

async function handleCaptureResult(result) {
  await chrome.storage.local.remove("pendingCapture");
  if (result.status !== "ok" || !result.raw) { toast(result.error || "Couldn't read this page."); return; }
  const raw = result.raw;
  const hadGoal = !!S.decision; // goal checks only make sense once a decision exists
  if (!S.decision) {
    // Capture-first: create the decision from the page, ask priorities afterwards.
    const isLaptop = looksLikeLaptop(raw);
    const topic = TOPICS.find((t) => t.id === pageTopics(raw)[0]);
    const title = isLaptop ? "Choosing a laptop" : topic ? `Choosing ${topic.label}` : "Choosing " + shorten(raw.name ? raw.name.text : raw.docTitle).split(" ").slice(0, 3).join(" ");
    S.decision = newDecision({ description: "", title, category: isLaptop ? "laptop" : "general" });
    const lu = localUnderstand(isLaptop ? "laptop" : "");
    S.decision.questions = lu.questions;
    S.decision.setupComplete = false;
    await save();
  }
  const option = normalize(raw, S.decision.category);
  option.pageText = compactPage(raw);
  option.fromTabTitle = !raw.name || /tab title|metadata/.test(raw.name.source || "");
  const dup = S.decision.options.find((o) => o.url === option.url);
  const general = isAiGeneral();
  if (general) option.confidence = "high";
  const warnings = localFitCheck(raw, option, hadGoal ? S.decision : null);
  S.pending = { option, raw, editing: !general && option.confidence === "low" && !warnings.length, duplicateOf: dup ? dup.id : null, warnings, aiWarnings: [] };
  S.view = "options";
  S.screen = "main";
  if (general) extractGeneral(option); // runs in the background; the card shows progress
}

// ---------- any-decision mode (Gemini) ----------
function aiCriteria(d = S.decision) { return (d.criteria || []).filter((c) => c.kind === "ai"); }
function isAiGeneral(d = S.decision) { return !!d && d.category !== "laptop" && S.ai.enabled && aiCriteria(d).length > 0; }

async function extractGeneral(option, { quiet = false } = {}) {
  const d = S.decision;
  const crits = aiCriteria(d);
  if (!crits.length || !option.pageText) return 0;
  S.busy.extract = (S.busy.extract || 0) + 1; READING.add(option); render();
  let filled = 0;
  try {
    const r = await generateJSON(promptExtractGeneral(d, crits, option.pageText), { timeoutMs: 45000, task: "read page" });
    filled = applyExtraction(option, crits, r, option.pageText);
    option.aiReadAt = Date.now();
    const aiW = aiFitWarnings(r, d);
    if (S.pending && S.pending.option === option) {
      // Skip AI warnings that repeat what the simple checks already said.
      const kinds = new Set((S.pending.warnings || []).map((x) => x.kind));
      S.pending.aiWarnings = aiW.filter((x) => !kinds.has(x.kind));
    } else if (aiW.length && d.options.includes(option)) {
      // Already added before Gemini finished: keep the warning on the option itself.
      option.fitWarnings = [...(option.fitWarnings || []), ...aiW.filter((x) => !(option.fitWarnings || []).some((y) => y.kind === x.kind))];
      if (!quiet) toast(`"${option.name}" may not belong in this decision. See the note on its card.`);
    }
    if (r.name && option.fromTabTitle) option.name = String(r.name).slice(0, 80);
    if (r.price_inr && !option.attrs.price) {
      const v = parseValue("price", r.price_inr);
      if (v) option.attrs.price = { value: v, display: displayFor("price", v), provenance: "ai", source: "Filled in by Gemini from the page text" };
    }
    if (!quiet) toast(filled ? `Read ${filled} of ${crits.length} things you care about from this page.` : "Couldn't find your criteria on this page. You can fill them in with Edit.");
  } catch (e) {
    if (!quiet) toast(e instanceof AiUnavailable ? "Add a Gemini key in Settings to read pages with AI." : "AI reading failed: " + e.message);
  }
  S.busy.extract--; READING.delete(option);
  if (S.batch) S.batch.done++;
  if (S.decision && S.decision.options.includes(option)) await save();
  render();
  return filled;
}

async function fillAllMissing() {
  const crits = aiCriteria();
  const todo = S.decision.options.filter((o) => o.pageText && crits.some((c) => !(o.aiValues && o.aiValues[c.id])));
  if (!todo.length) { toast("Nothing to fill: either every value is in, or the options were saved before page text was kept."); return; }
  // Read up to 3 pages at a time instead of one after another.
  let total = 0, next = 0;
  const worker = async () => { while (next < todo.length) { const o = todo[next++]; const n = await extractGeneral(o, { quiet: true }); total += n; } };
  S.batch = { total: todo.length, done: 0 };
  try { await Promise.all([worker(), worker(), worker()]); } finally { S.batch = null; render(); }
  const fail = lastAiFailure();
  if (!total && fail) toast(`Gemini couldn't read the pages: ${fail.error || "unknown error"}. Check the key and model in Settings.`);
  else toast(`Filled ${total} value${total === 1 ? "" : "s"} across ${todo.length} option${todo.length === 1 ? "" : "s"}.`);
}

async function aiFillGaps(target, raw) {
  if (!raw) { toast("The page text is no longer available. Capture the page again to use AI."); return; }
  S.busy.ai = true; render();
  try {
    const r = await generateJSON(promptExtractLaptop(raw), { task: "fill laptop gaps" });
    const map = { price: r.price_inr, cpu: r.cpu, ram: r.ram_gb, storage: r.storage_gb, gpu: r.gpu, display: r.display_inches, weight: r.weight_kg, battery: r.battery_hours, os: r.os, rating: r.rating_out_of_5 };
    let filled = 0;
    Object.entries(map).forEach(([k, v]) => {
      if (target.attrs[k] || v == null || v === "") return;
      const val = parseValue(k, v);
      if (val == null) return;
      target.attrs[k] = { value: val, display: displayFor(k, val), provenance: "ai", source: "Filled in by Gemini from the page text" };
      filled++;
    });
    target.confidence = confidenceOf(target, S.decision.category);
    toast(filled ? `AI filled ${filled} missing detail${filled > 1 ? "s" : ""}. They're marked AI.` : "AI couldn't find more details on this page.");
  } catch (e) {
    toast(e instanceof AiUnavailable ? "Add a Gemini key in Settings to use AI." : "AI extraction failed: " + e.message);
  }
  S.busy.ai = false; render();
}

// ---------- decisions ----------
function newDecision({ description, title, category, budgetMax = null }) {
  return {
    id: uid("dec"), title, description, category, budgetMax, osPreference: null,
    createdAt: new Date().toISOString(), setupComplete: false, questions: [], answers: {},
    criteria: category === "laptop" ? laptopCriteriaFrom([], []) : generalCriteriaFrom([]),
    options: [], recommendation: null, notes: ""
  };
}

async function startFromDescription(description) {
  if (!description.trim()) { toast("Describe what you're deciding first, or add a page."); return; }
  // Setup appears straight away from local rules. Gemini, when on, improves it in the background.
  const u = localUnderstand(description);
  const d = newDecision({ description, title: u.title, category: u.category, budgetMax: u.budgetMax });
  d.answers = { uses: u.uses || [], mustHaves: u.mustHaves || [], dealbreakers: "" };
  d.questions = u.questions;
  d.understoodBy = "local";
  d.priceRelevant = true;
  const topics = topicsOf(description);
  if (topics.includes("job")) { d.priceRelevant = false; d.questions = d.questions.filter((q) => q.id !== "budget"); }
  const topic = TOPICS.find((t) => t.id === topics[0]);
  if (d.category !== "laptop" && topic) d.title = `Choosing ${topic.label}`;
  S.decision = d;
  S.setupDraft = { ...d.answers, budget: d.budgetMax || "" };
  if (d.category !== "laptop") prepareCriteriaChoices(topics);
  if (!d.questions.length) await finishSetup();
  await save();
  render();
  if (S.ai.enabled && d.category !== "laptop" && !d.setupComplete) refineSetupInBackground(d);
}

function prepareCriteriaChoices(topics) {
  const sugg = presetsFor(topics);
  S.setupDraft.suggestions = sugg;
  S.setupDraft.picked = sugg.slice(0, 3).map((x) => x.label);
  S.setupDraft.custom = "";
}

// Gemini refines the setup while the person is already answering: better title, a question
// about their situation, and extra criteria suggestions. Nothing waits on it.
async function refineSetupInBackground(d) {
  S.busy.suggest = true; render();
  const stillHere = () => S.decision === d && S.setupDraft && !d.setupComplete;
  const jobs = [];
  if (d.description) {
    jobs.push(generateJSON(promptUnderstandDecision(d.description), { task: "understand decision" }).then((r) => {
      if (!stillHere()) return;
      if (r.title) d.title = String(r.title).slice(0, 60);
      if (r.priceRelevant === false) { d.priceRelevant = false; d.questions = d.questions.filter((q) => q.id !== "budget"); }
      if (!d.budgetMax && typeof r.budgetMax === "number" && r.budgetMax > 0 && !S.setupDraft.budget) {
        d.budgetMax = Math.round(r.budgetMax); S.setupDraft.budget = d.budgetMax;
        d.questions = d.questions.filter((q) => q.id !== "budget");
      }
      const q1 = (r.questions || []).find((q) => q && /^q\d$/.test(q.id) && q.text);
      if (q1 && !S.setupDraft.dealbreakers) d.questions = d.questions.map((q) => (q.id === "dealbreakers" ? { id: "situation", text: q1.text } : q));
      render();
    }).catch(() => {}));
  }
  jobs.push(generateJSON(promptCriteria(d, [], d.options.map((o) => o.name).slice(0, 5)), { task: "suggest criteria" }).then((r) => {
    if (!stillHere()) return;
    S.setupDraft.suggestions = mergeSuggestions(S.setupDraft.suggestions || [], r.criteria);
    if (r.priceRelevant === false) d.priceRelevant = false;
    render();
  }).catch(() => {}));
  await Promise.allSettled(jobs);
  S.busy.suggest = false;
  if (stillHere()) render();
}

function buildCriteria(picked, d) {
  const crits = [];
  if (d.priceRelevant !== false) crits.push({ id: "price", label: "Price", kind: "auto", weight: 3 });
  if (!S.ai.enabled) crits.push({ id: "rating", label: "Store rating", kind: "auto", weight: 2 });
  picked.forEach((c, i) => {
    const base = { id: "g" + i + "_" + Math.random().toString(36).slice(2, 6), label: c.label.slice(0, 40), weight: 4, help: c.help || "" };
    crits.push(S.ai.enabled
      ? { ...base, kind: "ai", type: c.type || "judgment", unit: c.unit || null, direction: c.direction || "higher" }
      : { ...base, kind: "manual" });
  });
  return crits;
}

// Gemini proposes criteria for a general decision. Returns false if it could not.
async function aiCriteriaFor(d, a) {
  if (!S.ai.enabled || d.category === "laptop") return false;
  const qa = (d.questions || []).filter((q) => q.id !== "budget").map((q) => ({ q: q.text, a: (a[q.id] || "").trim() }));
  try {
    const pre = S.criteriaPrefetch && S.criteriaPrefetch.decisionId === d.id ? S.criteriaPrefetch.promise : null;
    S.criteriaPrefetch = null;
    const unanswered = qa.every((x) => !x.a) && !d.options.length;
    let r = unanswered && pre ? await pre : null;
    if (!r) r = await generateJSON(promptCriteria(d, qa, d.options.map((o) => o.name).slice(0, 5)), { task: "suggest criteria" });
    const list = (Array.isArray(r.criteria) ? r.criteria : []).filter((c) => c && c.label).slice(0, 7);
    if (!list.length) return false;
    const crits = [];
    if (r.priceRelevant !== false) crits.push({ id: "price", label: "Price", kind: "auto", weight: 3 });
    list.forEach((c, i) => {
      const type = ["number", "boolean", "judgment"].includes(c.type) ? c.type : "judgment";
      crits.push({
        id: "g" + i + "_" + Math.random().toString(36).slice(2, 6), label: String(c.label).slice(0, 40), kind: "ai", type,
        unit: c.unit || null, direction: c.direction === "lower" ? "lower" : "higher",
        weight: Math.max(1, Math.min(5, Math.round(+c.weight || 3))), help: c.help ? String(c.help).slice(0, 160) : ""
      });
    });
    d.criteria = crits;
    d.priceRelevant = r.priceRelevant !== false;
    return true;
  } catch (e) {
    if (!(e instanceof AiUnavailable)) toast("AI couldn't suggest criteria, so I used the simple setup. " + e.message);
    return false;
  }
}

async function finishSetup() {
  const d = S.decision;
  const a = S.setupDraft || d.answers || {};
  if (a.budget !== undefined && a.budget !== "") d.budgetMax = parseBudget(String(a.budget)) || (+String(a.budget).replace(/[^\d.]/g, "") || null);
  d.answers = { ...d.answers, ...a };
  if (d.category === "laptop") {
    const uses = a.uses || [], musts = a.mustHaves || [];
    d.criteria = laptopCriteriaFrom(uses, musts);
    d.osPreference = musts.includes("windows") ? "windows" : musts.includes("mac") ? "mac" : null;
  } else {
    if (!d.description && a.about) d.description = a.about;
    if (a.custom && a.custom.trim()) addCustomSuggestion(a.custom);
    const sit = d.questions.find((q) => q.id === "situation");
    if (sit && a.situation) d.description = `${d.description || ""}\n${sit.text} ${a.situation}`.trim();
    const picked = (a.suggestions || []).filter((x) => (a.picked || []).includes(x.label));
    if (picked.length) d.criteria = buildCriteria(picked, d);
    else if (!(await aiCriteriaFor(d, a))) d.criteria = generalCriteriaFrom([]);
    d.notes = a.dealbreakers || "";
  }
  d.setupComplete = true;
  S.setupDraft = null;
  S.view = d.options.length ? "compare" : "options";
  if (isAiGeneral(d) && d.options.length) { await save(); fillAllMissing(); }
}

async function closeDecision(chosenId) {
  const d = S.decision;
  d.closedAt = new Date().toISOString();
  d.chosenOptionId = chosenId || null;
  S.archive = [d, ...S.archive].slice(0, 30);
  S.decision = null; S.pending = null; S.view = "options"; S.menu = false;
  await save(); render();
  toast(chosenId ? "Decision saved as done." : "Decision closed and kept in history.");
}

function exportDecision() {
  const blob = new Blob([JSON.stringify(S.decision, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `decision-${S.decision.title.replace(/\W+/g, "-").toLowerCase()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- recommendation ----------
function factsFor(ev) {
  return {
    priorities: ev.crits.map((c) => ({ criterion: c.label, weight: c.weight + "/5" })),
    ranking: ev.ranked.map((r, i) => ({
      rank: i + 1, name: r.option.name, store: r.option.host,
      overallScore: r.total == null ? null : +r.total.toFixed(1),
      constraintIssues: r.issues, missingData: r.missing,
      perCriterion: Object.fromEntries(ev.crits.map((c) => [c.label, r.per[c.id] ? { score: +r.per[c.id].score.toFixed(1), basedOn: r.per[c.id].basis, dataSource: r.per[c.id].provenance } : "missing"]))
    }))
  };
}

async function requestAiExplanation() {
  const d = S.decision;
  const ev = evaluate(d);
  S.busy.rec = true; render();
  try {
    const r = await generateJSON(promptRecommendation(d, factsFor(ev)), { task: "explain" });
    d.recommendation = { at: new Date().toISOString(), sig: signature(d), ai: r, error: null };
  } catch (e) {
    d.recommendation = { at: new Date().toISOString(), sig: signature(d), ai: null, error: e instanceof AiUnavailable ? null : e.message };
  }
  S.busy.rec = false;
  await save(); render();
}

// ---------- rendering ----------
// ---------- activity: one prominent place that says what is loading ----------
const READING = new Set();          // option objects Gemini is reading right now
let actLast = null, actDoneKey = null, actDoneUntil = 0, actTimer = null;
const DONE_TEXT = { start: "Ready", setup: "Ready to compare", capture: "Page read", extract: "Pages read", ai: "Details filled in", price: "Prices checked", suggest: "Suggestions ready", rec: "Explanation ready", test: "Connection checked" };
function currentActivity() {
  const b = S.busy, list = [];
  if (b.start) list.push({ k: "start", t: "Understanding what you're deciding" });
  if (b.setup) list.push({ k: "setup", t: "Working out what to compare" });
  if (b.capture) list.push({ k: "capture", t: "Reading this page" });
  if (b.extract > 0) {
    const bt = S.batch;
    list.push(bt && bt.total > 1 ? { k: "extract", t: `Reading ${bt.total} pages with AI: ${bt.done} of ${bt.total} done`, p: bt.done / bt.total } : { k: "extract", t: "Reading the page with AI" });
  }
  if (b.ai) list.push({ k: "ai", t: "Filling in missing details with AI" });
  const pb = Object.values(S.priceBusy || {});
  if (pb.length) {
    const all = pb.flatMap((x) => Object.values(x || {})), done = all.filter((x) => x !== "checking").length;
    list.push(all.length ? { k: "price", t: `Checking prices on other stores: ${done} of ${all.length}`, p: done / all.length } : { k: "price", t: "Checking prices on other stores" });
  }
  if (b.suggest) list.push({ k: "suggest", t: "Finding more suggestions" });
  if (b.rec) list.push({ k: "rec", t: "Writing the explanation" });
  if (b.test) list.push({ k: "test", t: "Testing the connection to Gemini" });
  return list;
}
function renderActivity() {
  app.querySelectorAll(".act-banner").forEach((x) => x.remove());
  const list = currentActivity();
  let html = "";
  if (list.length) {
    actLast = list[0].k; actDoneKey = null;
    const m = list[0], more = list.length - 1, det = m.p != null;
    html = `<div class="act-banner busy" role="status" aria-live="polite"><div class="act-row"><span class="spinner"></span><span class="act-text">${esc(m.t)}${more ? ` <span class="act-more">and ${more} more</span>` : ""}</span></div><div class="act-bar${det ? "" : " indet"}"><i style="${det ? `width:${Math.max(6, Math.round(m.p * 100))}%` : ""}"></i></div></div>`;
  } else {
    if (actLast) { actDoneKey = actLast; actLast = null; actDoneUntil = Date.now() + 2600; clearTimeout(actTimer); actTimer = setTimeout(() => { if (!currentActivity().length) app.querySelectorAll(".act-banner.done").forEach((x) => x.remove()); }, 2700); }
    if (actDoneKey && Date.now() < actDoneUntil) html = `<div class="act-banner done" role="status" aria-live="polite"><div class="act-row">${icon("check", "s")}<span class="act-text">${esc(DONE_TEXT[actDoneKey] || "Done")}</span></div><div class="act-bar"><i style="width:100%"></i></div></div>`;
  }
  if (!html) return;
  const anchor = app.querySelector(".tabs") || app.querySelector(".topbar");
  if (anchor) anchor.insertAdjacentHTML("afterend", html);
}
function readingSkeleton(text) {
  return `<div class="skel-wrap" role="status"><div class="skel-label">${icon("spark", "xs")}<span>${esc(text)}</span></div><div class="skel-row"><i></i><i></i><i></i></div></div>`;
}
const aiDot = () => {
  const fail = S.ai.enabled && lastAiFailure();
  const st = !S.ai.enabled ? "off" : fail ? "err" : "on";
  const tip = st === "on" ? `AI connected (${S.ai.model || "Gemini"}). Open settings.` : st === "err" ? `AI error: ${(fail && fail.error) || "last call failed"}. Open settings.` : "AI is off. Add a Gemini key in Settings.";
  return `<button class="icon ai-dot ${st}" data-act="settings" aria-label="${esc(tip)}" title="${esc(tip)}">${icon("spark")}<i aria-hidden="true"></i></button>`;
};

function render() {
  renderScreen();
  renderActivity();
}
function renderScreen() {
  if (S.screen === "settings") return renderSettings();
  if (S.screen === "archive") return renderArchive();
  if (S.screen === "quick" && S.quick) return renderQuick();
  if (!S.decision) return renderHome();
  if (!S.decision.setupComplete && S.setupDraft) return renderSetup();
  return renderWorkspace();
}

function topbar(title, extra = "", plain = false) {
  return `<div class="topbar"><div class="brand-mark" aria-hidden="true">${icon("balance")}</div><div class="title${plain ? " plain" : ""}">${esc(title)}</div><div class="spacer"></div>${aiDot()}${themeBtn()}${extra}</div>`;
}

function aiStatusLine() {
  return S.ai.enabled
    ? `<span class="status-dot on"></span>AI connected (${esc(S.ai.model)})`
    : `<span class="status-dot"></span>AI not set up. Everything still works; recommendation text is simpler.`;
}

function renderHome() {
  app.innerHTML = `
    ${topbar("Decision Companion", `<button class="icon" data-act="settings" aria-label="Settings" title="Settings">${icon("settings")}</button>`, true)}
    <div class="pad stack">
      <h2 class="hero">What are you deciding?</h2>
      <p class="muted">Say it in your own words. I'll ask at most three quick questions, then you add options as you browse.</p>
      <div class="composer">
        <label for="desc" class="sr">Describe your decision</label>
        <textarea id="desc" placeholder="For example: I need a laptop for college under ₹70,000. Mostly coding, some light gaming, and I carry it every day."></textarea>
        <div class="row">
          <button class="chip-btn" data-act="capture">${icon("addPage", "s")}Add this page first</button>
          <div class="spacer"></div>
          ${S.busy.start ? '<span class="small faint">Setting up</span>' : ""}
          <button class="send" data-act="start" aria-label="Start" title="Start" ${S.busy.start ? "disabled" : ""}>${S.busy.start ? '<span class="spinner"></span>' : icon("arrowUp")}</button>
        </div>
      </div>
      <div class="choice-tiles">
        <button class="tile" data-act="quick-price">${icon("tag")}<b>Find the best price</b><span>for the product on this page, across stores</span></button>
        <button class="tile" data-act="capture">${icon("columns")}<b>Compare with other options</b><span>start a decision from this page</span></button>
      </div>
      ${accessCard()}
      <p class="faint small">Works on any website. Laptop pages on Amazon.in, Flipkart, Croma and Dell are read most accurately.</p>
      <p class="small muted">${aiStatusLine()}</p>
      ${S.archive.length ? `<button class="ghost past" data-act="archive">${icon("history", "s")}Past decisions (${S.archive.length})</button>` : ""}
    </div>`;
  const ta = document.getElementById("desc");
  if (S._descDraft) ta.value = S._descDraft;
  ta.addEventListener("input", () => { S._descDraft = ta.value; });
}

function renderSetup() {
  const d = S.decision, a = S.setupDraft;
  const act = document.activeElement;
  const focusBefore = act && act.dataset && act.dataset.setup ? { key: act.dataset.setup, pos: act.selectionStart || 0 } : null;
  const qs = d.questions.map((q) => {
    let control = "";
    if (q.id === "budget") control = `<input type="text" data-setup="budget" placeholder="e.g. 70000 or 70k" value="${esc(a.budget || "")}">`;
    else if (q.id === "uses") control = `<div class="chips">${USE_OPTIONS.map((o) => `<button class="chip ${a.uses.includes(o.id) ? "on" : ""}" data-act="toggle" data-list="uses" data-id="${o.id}">${esc(o.label)}</button>`).join("")}</div>`;
    else if (q.id === "mustHaves") control = `<div class="chips">${MUST_OPTIONS.map((o) => `<button class="chip ${a.mustHaves.includes(o.id) ? "on" : ""}" data-act="toggle" data-list="mustHaves" data-id="${o.id}">${esc(o.label)}</button>`).join("")}</div>`;
    else if (q.id === "criteria") control = `<div class="chips">${(a.suggestions || []).map((x) => `<button class="chip ${(a.picked || []).includes(x.label) ? "on" : ""}" data-act="pick" data-label="${esc(x.label)}" title="${esc(x.help || "")}" aria-pressed="${(a.picked || []).includes(x.label)}">${esc(x.label)}</button>`).join("")}</div>
      <div class="row"><input type="text" data-setup="custom" placeholder="Add your own, e.g. after-sales service" value="${esc(a.custom || "")}"><button data-act="add-custom">Add</button></div>
      ${S.busy.suggest ? `<p class="small faint"><span class="spinner"></span>Finding more suggestions for your decision</p>` : ""}`;
    else control = `<input type="text" data-setup="${esc(q.id)}" value="${esc(a[q.id] || "")}">`;
    return `<div class="stack-s"><h3>${esc(q.text)}</h3>${control}</div>`;
  }).join("");
  const understood = [];
  if (d.budgetMax) understood.push(`budget up to ${displayFor("price", d.budgetMax)}`);
  if (d.answers.uses && d.answers.uses.length) understood.push("use: " + d.answers.uses.map((u) => USES.find((x) => x.id === u).label.toLowerCase()).join(", "));
  app.innerHTML = `
    ${topbar(d.title, `<button class="ghost" data-act="cancel-setup">Cancel</button>`)}
    <div class="pad stack">
      <p class="muted">${d.category === "laptop" ? "Got it, a laptop." : "Got it."}${understood.length ? " I noted " + esc(understood.join("; ")) + "." : ""} ${d.questions.length} quick question${d.questions.length > 1 ? "s" : ""}, all optional:</p>
      ${qs}
      <button class="primary block" data-act="finish-setup" ${S.busy.setup ? "disabled" : ""}>${S.busy.setup ? '<span class="spinner"></span>Working out what to compare' : "Continue"}</button>
      <p class="faint small">You can change any of this later under Priorities.</p>
    </div>`;
  app.querySelectorAll("[data-setup]").forEach((inp) => inp.addEventListener("input", () => { S.setupDraft[inp.dataset.setup] = inp.value; }));
  const custom = app.querySelector('[data-setup="custom"]');
  if (custom) custom.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); actions["add-custom"](); } });
  // Background updates re-render the setup; keep the person's cursor where it was.
  if (focusBefore) {
    const el = app.querySelector(`[data-setup="${focusBefore.key}"]`);
    if (el) { el.focus(); try { el.setSelectionRange(focusBefore.pos, focusBefore.pos); } catch (e) { /* ignore */ } }
  }
}

function decisionTopicIds(d = S.decision) {
  return d ? topicsOf([d.title, d.description, ...(d.options || []).map((o) => o.name)].join(" | ")) : [];
}

function addCustomSuggestion(text) {
  const labels = String(text).split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
  const topics = decisionTopicIds();
  labels.forEach((l) => {
    if (/^(price|cost|budget|cheap|cheaper|low price)$/i.test(l)) { toast("Price is already compared for you."); return; }
    // Fix typos and map to a known criterion ("more batery life" becomes "Battery life", in days).
    const n = normalizeCriterion(l, topics, S.setupDraft.suggestions || []);
    if (!n) return;
    let match = S.setupDraft.suggestions.find((x) => x.label.toLowerCase() === n.label.toLowerCase());
    if (!match) { match = n; S.setupDraft.suggestions.push(n); }
    if (!S.setupDraft.picked.includes(match.label)) S.setupDraft.picked.push(match.label);
  });
  S.setupDraft.custom = "";
}

// Criteria the person typed are "you score" ones when there is no AI. Tidy their names, and once a
// Gemini key is set, turn the ones nobody has scored yet into AI-read criteria and read the saved pages.
async function upgradeManualCriteria() {
  const d = S.decision;
  if (!d || d.category === "laptop") return;
  const topics = decisionTopicIds(d);
  const upgraded = [];
  let changed = false;
  d.criteria = d.criteria.map((c) => {
    if (c.kind !== "manual") return c;
    const n = normalizeCriterion(c.label, topics);
    if (!n) return c;
    const scored = d.options.some((o) => o.manualScores && o.manualScores[c.id] != null);
    if (n.label !== c.label || (!c.help && n.help)) changed = true;
    const tidy = { ...c, label: n.label, help: c.help || n.help };
    if (!S.ai.enabled || scored) return tidy;
    upgraded.push(n.label);
    changed = true;
    return { ...tidy, kind: "ai", type: n.type || "judgment", unit: n.unit || null, direction: n.direction || "higher" };
  });
  if (!changed) return;
  await save(); render();
  if (upgraded.length && d.options.some((o) => o.pageText)) {
    toast(`Reading your saved pages for ${upgraded.join(", ")}.`);
    await fillAllMissing();
  }
}

function renderWorkspace() {
  const d = S.decision;
  const n = d.options.length;
  const menu = S.menu === "title" ? `<div class="menu menu-left" role="menu">
      <button data-act="new-decision" role="menuitem">${icon("plus", "s")}New decision</button>
      <button data-act="archive" role="menuitem">${icon("history", "s")}Past decisions${S.archive.length ? ` (${S.archive.length})` : ""}</button>
      <button data-act="close-decision" role="menuitem">${icon("archive", "s")}Finish this decision</button>
    </div>` : S.menu ? `<div class="menu" role="menu">
      <button data-act="export" role="menuitem">${icon("download", "s")}Export decision (JSON)</button>
      <button data-act="settings" role="menuitem">${icon("settings", "s")}Settings</button>
    </div>` : "";
  const confirmNew = S.confirmNew ? `<div class="pad confirm-new"><div class="card accent stack-s" role="alertdialog" aria-label="Start a new decision">
      <p><b>Start a new decision?</b></p>
      <p class="small muted">“${esc(d.title)}”${n ? ` and its ${n} option${n === 1 ? "" : "s"}` : ""} will be saved in Past decisions. You can reopen it any time.</p>
      <div class="row"><button class="primary" data-act="new-decision">Start new</button><button class="ghost" data-act="cancel-new">Keep working</button></div>
    </div></div>` : "";
  let body = "";
  if (S.view === "options") body = viewOptions();
  else if (S.view === "compare") body = viewCompare();
  else if (S.view === "priorities") body = viewPriorities();
  else if (S.view === "decide") body = viewDecide();
  app.innerHTML = `
    <div class="topbar">
      <button class="title-btn" data-act="title-menu" aria-haspopup="menu" aria-expanded="${S.menu === "title"}" title="${esc(d.title)}"><span class="title">${esc(d.title)}</span>${icon("chevronDown", "s")}</button>
      <div class="spacer"></div>
      <button class="new-btn" data-act="new-decision" title="Start a new decision">${icon("plus", "s")}New</button>
      ${aiDot()}${themeBtn()}
      <button class="icon" data-act="menu" aria-label="More" title="More">${icon("more")}</button>
    </div>
    ${menu}
    ${confirmNew}
    <div class="tabs" role="tablist">
      <button class="${S.view === "options" ? "on" : ""}" data-act="view" data-view="options">${icon("list")}Options<span class="count">${n}</span></button>
      <button class="${S.view === "compare" ? "on" : ""}" data-act="view" data-view="compare">${icon("columns")}Compare</button>
      <button class="${S.view === "decide" ? "on" : ""}" data-act="view" data-view="decide">${icon("balance")}Decide</button>
      <button class="${S.view === "priorities" ? "on" : ""}" data-act="view" data-view="priorities">${icon("sliders")}Priorities</button>
    </div>
    ${!d.setupComplete ? `<div class="pad"><div class="card warn stack-s"><p><b>Tell me what matters to you</b> so comparisons and recommendations fit you.</p><button data-act="open-setup">Answer a few quick questions</button></div></div>` : ""}
    <div class="pad stack">${body}</div>`;
  bindWorkspaceInputs();
}

function specChips(option, category, limit = 6) {
  const defs = attrDefs(category).filter((a) => a.id !== "price");
  const base = defs.filter((a) => option.attrs[a.id])
    .map((a) => `<span class="spec">${esc(option.attrs[a.id].display)} ${prov(option.attrs[a.id].provenance, option.attrs[a.id].source)}</span>`);
  const ai = aiCriteria().filter((c) => option.aiValues && option.aiValues[c.id]).map((c) => {
    const v = option.aiValues[c.id];
    const shown = c.type === "judgment" ? `${v.display ? v.display + " · " : ""}${v.score != null ? Math.round(v.score) + "/10" : ""}` : v.display;
    return `<span class="spec"><span class="faint">${esc(c.label)}:</span> ${esc(shown)} ${prov(v.provenance, v.source)}</span>`;
  });
  return [...ai, ...base].slice(0, limit).join("");
}

function aiInputValue(c, v) {
  if (!v) return "";
  if (c.type === "judgment") return v.score != null ? String(Math.round(v.score)) : "";
  if (c.type === "boolean") return v.value == null ? "" : v.value ? "yes" : "no";
  return v.value == null ? "" : String(v.value);
}

function editForm(option, formId) {
  const defs = attrDefs(S.decision.category);
  return `<div class="stack-s" data-form="${formId}">
    <label class="field"><span>Name</span><input type="text" data-f="name" value="${esc(option.name)}"></label>
    <div class="grid2">
      ${defs.map((a) => {
        const at = option.attrs[a.id];
        const v = at ? (a.id === "price" ? at.value : at.display.replace(/[₹,]/g, "")) : "";
        return `<label class="field"><span>${esc(a.label)} ${at ? prov(at.provenance, at.source) : ""}</span><input type="text" data-f="${a.id}" value="${esc(v)}" placeholder="${a.unit ? esc(a.unit) : ""}"></label>`;
      }).join("")}
      ${aiCriteria().map((c) => {
        const v = option.aiValues && option.aiValues[c.id];
        const ph = c.type === "judgment" ? "score 0-10" : c.type === "boolean" ? "yes / no" : (c.unit || "number");
        return `<label class="field"><span>${esc(c.label)} ${v ? prov(v.provenance, v.source) : ""}</span><input type="text" data-ai="${c.id}" value="${esc(aiInputValue(c, v))}" placeholder="${esc(ph)}"></label>`;
      }).join("")}
    </div>
    <label class="field"><span>Your notes</span><input type="text" data-f="notes" value="${esc(option.notes || "")}" placeholder="e.g. friend recommends this"></label>
  </div>`;
}

function readEditForm(formId, option) {
  const root = app.querySelector(`[data-form="${formId}"]`);
  if (!root) return;
  const val = (f) => root.querySelector(`[data-f="${f}"]`).value.trim();
  option.name = val("name") || option.name;
  option.notes = val("notes");
  attrDefs(S.decision.category).forEach((a) => {
    const input = val(a.id);
    const cur = option.attrs[a.id];
    const curStr = cur ? (a.id === "price" ? String(cur.value) : cur.display.replace(/[₹,]/g, "")) : "";
    if (input === curStr) return;
    if (!input) { delete option.attrs[a.id]; return; }
    const v = parseValue(a.id, input);
    if (v == null) return;
    option.attrs[a.id] = { value: v, display: displayFor(a.id, v), provenance: "user", source: "Entered by you" };
  });
  aiCriteria().forEach((c) => {
    const el = root.querySelector(`[data-ai="${c.id}"]`); if (!el) return;
    const input = el.value.trim();
    option.aiValues = option.aiValues || {};
    const cur = option.aiValues[c.id];
    if (input === aiInputValue(c, cur)) return;
    if (!input) { delete option.aiValues[c.id]; return; }
    let value = null, score = null;
    if (c.type === "judgment") { score = Math.max(0, Math.min(10, parseFloat(input))); if (isNaN(score)) return; value = cur ? cur.value : null; }
    else if (c.type === "boolean") value = /^(y|yes|true|1)$/i.test(input);
    else { value = parseFloat(input.replace(/,/g, "")); if (isNaN(value)) return; }
    option.aiValues[c.id] = { value, score, display: c.type === "judgment" ? (cur && cur.display) || "" : displayAiValue(c, value), provenance: "user", source: "Entered by you" };
  });
  if (isAiGeneral()) { option.confidence = "high"; return; }
  option.confidence = confidenceOf(option, S.decision.category);
}

function accessCard() {
  if (!S.needsAccess) return "";
  return `<div class="card warn stack-s">
    <p><b>Allow reading pages you add?</b> Chrome needs your OK once before the extension can read sites other than Amazon.in, Flipkart, Croma and Dell. It only reads a page when you click Add, and nothing is sent anywhere unless AI is on.</p>
    <div class="row"><button class="primary" data-act="grant-access">Allow</button><button class="ghost" data-act="dismiss-access">Not now</button></div>
    <p class="small faint">Without this, right-click any page and choose "Add this page to my decision".</p>
  </div>`;
}

function pendingCard() {
  const p = S.pending; if (!p) return "";
  const o = p.option, cat = S.decision.category;
  const miss = missingCore(o, cat);
  const labels = Object.fromEntries(attrDefs(cat).map((a) => [a.id, a.label]));
  let conf = o.confidence === "high" ? `<p class="small muted">${cat === "laptop" ? "Found the price and key specs." : "Found the name and price."}</p>`
    : o.confidence === "medium" ? `<p class="small muted">Some details weren't on the page in a form I could read: ${esc(miss.map((m) => labels[m] || m).join(", "))}.</p>`
    : `<p class="small" style="color:var(--warn)">I couldn't read much from this page. Check the details below before adding.</p>`;
  const canAi = S.ai.enabled && miss.length && cat === "laptop";
  const general = isAiGeneral();
  if (general) {
    const crits = aiCriteria();
    const got = crits.filter((c) => o.aiValues && o.aiValues[c.id]).length;
    conf = READING.has(o) ? readingSkeleton("Reading the page for the things you care about")
      : got < crits.length * 0.4 ? `<p class="small fit-warning">Only found ${got} of ${crits.length} things you care about. This page may not be about the kind of option “${esc(S.decision.title)}” is comparing, or it hadn't finished loading.</p>`
      : `<p class="small muted">Found ${got} of ${crits.length} things you care about.${got < crits.length ? " Missing ones can be filled in with Edit details." : ""} Values marked AI were read by Gemini; hover to see the quote.</p>`;
  }
  const warns = [...(p.warnings || []), ...(p.aiWarnings || [])];
  const warnBlock = warns.length ? `<div class="fit-warnings stack-s" role="alert">${warns.map((x) => `<p class="small fit-warning" data-kind="${x.kind}" style="color:var(--warn)">${esc(x.text)}${x.ai ? " " + prov("ai") : ""}</p>`).join("")}</div>` : "";
  return `<div class="card accent stack-s">
    <div class="row"><h3>${p.duplicateOf ? "Already in this decision. Update it?" : warns.length ? "Check this page before adding" : `Add to “${esc(S.decision.title)}”?`}</h3><div class="spacer"></div><span class="host">${esc(o.host)}</span></div>
    ${p.editing ? editForm(o, "pending") : `
      <div class="option-name">${esc(o.name)}</div>
      ${o.attrs.price ? `<div class="price">${esc(o.attrs.price.display)} ${prov(o.attrs.price.provenance, o.attrs.price.source)}</div>` : `<div class="small faint">No price found</div>`}
      <div class="chips">${specChips(o, cat, 8)}</div>`}
    ${warnBlock}
    ${conf}
    <div class="row wrap">
      <button class="primary" data-act="confirm-pending">${p.duplicateOf ? "Update" : warns.length ? "Add anyway" : "Add"}</button>
      ${warns.some((x) => x.kind === "goal" && x.topic) ? `<button data-act="new-from-pending">Start a new decision for this</button>` : ""}
      ${p.editing ? "" : `<button data-act="edit-pending">Edit details</button>`}
      ${canAi ? `<button data-act="ai-pending" ${S.busy.ai ? "disabled" : ""}>${S.busy.ai ? '<span class="spinner"></span>Reading' : "Fill gaps with AI"}</button>` : ""}
      <div class="spacer"></div>
      <button class="ghost" data-act="discard-pending">Discard</button>
    </div>
  </div>`;
}

// ---------- prices on other stores ----------
function storeNameOf(o) { const st = storeOfHost(o.host) || (flightApplies(o) ? flightSiteOf(o.host) : hotelSiteOf(o.host)); return st ? st.name : String(o.host || "").replace(/^www\./, ""); }
// Price check for products (other stores) or hotels (other travel sites, same dates and guests).
const priceCheckOn = (d, o) => flightApplies(o) || hotelApplies(o) || priceCheckApplies(d, decisionTopicIds(d), o);

const findPriceOption = (id) => (S.quick && S.quick.option.id === id ? S.quick.option : S.decision && S.decision.options.find((x) => x.id === id));
async function runPriceCheck(id) {
  const o = findPriceOption(id);
  if (!o || S.priceBusy[id]) return;
  S.priceBusy[id] = {};
  S.offersOpen[id] = true;
  render();
  try {
    // With Gemini on, it picks between listings when the model code alone can't settle the match.
    const aiPick = S.ai.enabled ? async (prompt) => {
      const r = await generateJSON(prompt, { timeoutMs: 20000, task: "match listing" });
      return r && Number.isInteger(r.index) ? { index: r.index, same: r.same === true, reason: String(r.reason || "").slice(0, 80) } : null;
    } : null;
    const onUpdate = (sid, entry) => { if (S.priceBusy[id]) { S.priceBusy[id][sid] = entry.status; render(); } };
    const res = flightApplies(o) ? await checkFlightSites(o, onUpdate)
      : hotelApplies(o) ? await checkHotelSites(o, onUpdate, { aiPick }) : await checkOtherStores(o, onUpdate, { aiPick });
    const cur = findPriceOption(id);
    if (cur) cur.priceCheck = res;
    await save();
  } catch (e) {
    toast("Couldn't check other stores: " + e.message);
  } finally {
    delete S.priceBusy[id];
    render();
  }
}

// Sets the option's price (used by scoring) to a store offer, or back to the page price.
function usePrice(id, storeId) {
  const o = S.decision.options.find((x) => x.id === id);
  if (!o) return;
  if (storeId === "page") { if (o.pagePrice) { o.attrs.price = o.pagePrice; delete o.pagePrice; } return; }
  const e = o.priceCheck && o.priceCheck.stores[storeId];
  if (!e || !e.offer || e.offer.match !== "same") return;
  if (!o.pagePrice) o.pagePrice = o.attrs.price;
  o.attrs.price = { value: e.offer.price, display: fmtINR(e.offer.price), provenance: "store", store: e.name, url: e.offer.url,
    source: `Listed on ${e.name}, found by store search ${new Date(o.priceCheck.checkedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` };
  toast(`Using the ${e.name} price. Scores now use ${fmtINR(e.offer.price)}.`);
}

function addOfferAsOption(id, storeId) {
  const o = S.decision.options.find((x) => x.id === id);
  const e = o && o.priceCheck && o.priceCheck.stores[storeId];
  if (!e || !e.offer) return;
  let host = ""; try { host = new URL(e.offer.url).hostname; } catch (err) {}
  S.decision.options.push({ id: uid("opt"), name: shorten(e.offer.title), fullName: e.offer.title, url: e.offer.url, host, image: null,
    capturedAt: new Date().toISOString(), manualScores: {}, notes: `Added from a ${e.name} search. Open its page and add it again to read the full details.`,
    attrs: { price: { value: e.offer.price, display: fmtINR(e.offer.price), provenance: "store", store: e.name, url: e.offer.url, source: `Listed on ${e.name}, found by store search` } } });
  toast("Added as a separate option. Open its page and add it again for full details.");
}

function priceBlock(o) {
  const d = S.decision;
  if (!priceCheckOn(d, o)) return "";
  const busy = S.priceBusy[o.id];
  const pc = o.priceCheck;
  const flight = flightApplies(o), hotel = !flight && hotelApplies(o), travel = flight || hotel;
  const W = flight ? { same: "Same flight", sites: "sites", none: "This flight wasn't found elsewhere" }
    : hotel ? { same: "Same hotel", sites: "sites", none: "No listing of this hotel found" } : { same: "Same model", sites: "stores", none: "No same-model listing found" };
  if (!pc && !busy) return `<div class="row"><button class="sm" data-act="price-check" data-id="${o.id}">${icon("search", "s")}${travel ? "Check other travel sites" : "Check other stores"}</button></div>`;
  const home = flight ? flightSiteOf(o.host) : hotel ? hotelSiteOf(o.host) : storeOfHost(o.host);
  const targets = (flight ? FLIGHT_SITES : hotel ? HOTEL_TARGETS : STORES).filter((s) => s !== home);
  if (busy) {
    const done = Object.values(busy).filter((x) => x !== "checking").length;
    return `<div class="offer-strip"><span class="spinner"></span><span>Checking ${esc(targets.map((s) => s.name).join(", "))} (${done} of ${targets.length} done)</span></div>`;
  }
  const best = bestSameOffer(o);
  const cur = o.attrs.price.value;
  const checked = Object.values(pc.stores).filter((e) => e.status !== "failed").length;
  const stale = Date.now() - new Date(pc.checkedAt).getTime() > CACHE_MS;
  // "Lowest" is worked out across your own page and every same-model offer; ties all get the tag.
  const pageP = o.pagePrice || o.attrs.price;
  const sameEntries = Object.entries(pc.stores).filter(([, e]) => e.offer && e.offer.match === "same");
  const allPrices = [pageP.value, ...sameEntries.map(([, e]) => e.offer.price)];
  const minP = Math.min(...allPrices);
  const tagLowest = sameEntries.length > 0 && allPrices.some((v) => v !== minP);
  const isLowest = (v) => tagLowest && v === minP;
  const cheaper = sameEntries.filter(([, e]) => e.offer.price === minP && e.offer.price < pageP.value).map(([, e]) => e.name);
  const summary = !sameEntries.length ? W.none
    : cheaper.length ? `Lowest <b>${esc(fmtINR(minP))}</b> at ${esc(cheaper.join(" and "))}`
    : !tagLowest ? `Same price on every store`
    : `Your page has the lowest price`;
  const diff = (v) => { const dlt = v - cur; return dlt === 0 ? `<span class="diff">same price</span>` : `<span class="diff ${dlt > 0 ? "up" : "down"}">${dlt > 0 ? "+" : "−"}${esc(fmtINR(Math.abs(dlt)))}</span>`; };
  const open = !!S.offersOpen[o.id];
  const strip = `<button class="offer-strip" data-act="price-toggle" data-id="${o.id}" aria-expanded="${open}">${icon("tag", "s")}<span>${summary}, ${checked} of ${targets.length} ${W.sites} read</span><span class="spacer"></span><span class="link">${open ? "Hide" : "Show"}</span></button>`;
  if (!open) return strip;
  const inUsePage = !o.pagePrice;
  const rows = [`<div class="offer"><div class="offer-main"><b>${esc(storeNameOf(o))}</b>${isLowest(pageP.value) ? ` <span class="lowest">Lowest</span>` : ""}<span class="offer-price">${esc(pageP.display)}</span></div>
      <p class="small muted offer-title" title="${esc(o.fullName || o.name)}">${esc(o.fullName || o.name)}</p>
      <div class="row small">${inUsePage ? `<span class="match user">${icon("check", "s")}Your page, in use</span>` : `<span class="match">Your page</span>${diff(pageP.value)}<span class="spacer"></span><button class="sm${pageP.value > cur ? " ghost" : ""}" data-act="use-price" data-id="${o.id}" data-store="page">Use this price</button>`}</div></div>`];
  const order = Object.entries(pc.stores).sort((a, b) => ((a[1].offer && a[1].offer.price) || 1e12) - ((b[1].offer && b[1].offer.price) || 1e12));
  for (const [sid, e] of order) {
    if (e.status === "failed") { rows.push(`<p class="small fit-warning">Couldn't read ${esc(e.name)}${/human check/.test(e.error || "") ? ", it asked for a human check" : ""}. <a href="${esc(e.searchUrl)}" target="_blank" rel="noopener">Open the search there</a> and add the page yourself if you like.</p>`); continue; }
    if (!e.offer) { rows.push(`<div class="offer"><div class="offer-main"><b>${esc(e.name)}</b><span class="faint small">${esc(e.note || "No match")}</span></div><div class="row small"><a href="${esc(e.searchUrl)}" target="_blank" rel="noopener">See the search there</a></div></div>`); continue; }
    const f = e.offer, same = f.match === "same";
    const inUse = o.attrs.price.provenance === "store" && o.attrs.price.store === e.name;
    rows.push(`<div class="offer"><div class="offer-main"><b>${esc(e.name)}</b>${same && isLowest(f.price) ? ` <span class="lowest">Lowest</span>` : ""}<span class="offer-price">${esc(fmtINR(f.price))}</span></div>
      <p class="small muted offer-title" title="${esc(f.title)}">${esc(f.title)}${f.note ? ` <span class="faint">(${esc(f.note)})</span>` : ""}</p>
      <div class="row wrap small">${same ? `<span class="match same">${icon("check", "s")}${inUse ? `${W.same}, in use` : f.ai ? `${W.same}, per Gemini` : W.same}</span>` : `<span class="match maybe">${icon("alert", "s")}Maybe: ${esc(f.reason || "check the listing")}</span>`}${inUse ? "" : diff(f.price)}<span class="spacer"></span>
        ${same && !inUse ? `<button class="sm${f.price > cur ? " ghost" : ""}" data-act="use-price" data-id="${o.id}" data-store="${sid}">Use this price</button>` : ""}
        ${!same ? `<button class="sm ghost" data-act="offer-option" data-id="${o.id}" data-store="${sid}">${icon("plus", "s")}Add as separate option</button>` : ""}
        <a class="sm" href="${esc(f.url)}" target="_blank" rel="noopener">${icon("external", "s")}Open</a></div></div>`);
  }
  return `${strip}<div class="offers">${rows.join("")}
    <div class="row small faint"><span>Checked ${esc(timeAgo(pc.checkedAt))}${stale ? ", may be out of date" : ""}. ${pc.kind === "hotel" && pc.stay ? `${esc(stayLine(pc.stay))}, ${pc.basis === "stay" ? "whole stay" : "per night"}, before taxes and fees.` : pc.kind === "flight" && pc.flight ? `${esc(flightLine(pc.flight))}. Fares as listed in search results; the final fare can change at booking.` : "Listed prices only, without bank or coupon offers."}</span><span class="spacer"></span><button class="sm ghost" data-act="price-check" data-id="${o.id}">${icon("refresh", "s")}Refresh</button></div></div>`;
}

// Verdict line: where the winner is cheapest, and whether a cheaper listing would change the winner.
function flightLine(f) {
  const day = new Date(f.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  return `${f.numbers.join(" + ")}, ${f.from} to ${f.to}, ${day}${f.dep ? ` at ${f.dep}` : ""}, ${f.adults} adult${f.adults > 1 ? "s" : ""}`;
}

function stayLine(st) {
  const f = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return `${f(st.checkin)} to ${f(st.checkout)}, ${st.nights} night${st.nights > 1 ? "s" : ""}, ${st.adults} adult${st.adults > 1 ? "s" : ""}${st.rooms > 1 ? `, ${st.rooms} rooms` : ""}`;
}

function whereToBuy(d, top) {
  const out = [];
  const b = bestSameOffer(top.option);
  if (b && top.option.attrs.price && b.price < top.option.attrs.price.value) out.push(`Also ${esc(fmtINR(b.price))} at ${esc(b.store)}, ${top.option.priceCheck.kind === "hotel" ? "same hotel and dates" : top.option.priceCheck.kind === "flight" ? "same flight" : "same model"}, checked ${esc(timeAgo(top.option.priceCheck.checkedAt))}.`);
  else if (top.option.attrs.price && top.option.attrs.price.provenance === "store") out.push(`Best price found: ${esc(top.option.attrs.price.display)} at ${esc(top.option.attrs.price.store)}.`);
  for (const o of d.options) {
    if (o.id === top.option.id) continue;
    const ob = bestSameOffer(o);
    if (!ob || !o.attrs.price || ob.price >= o.attrs.price.value) continue;
    const alt = { ...d, options: d.options.map((x) => (x.id === o.id ? { ...x, attrs: { ...x.attrs, price: { ...x.attrs.price, value: ob.price, display: fmtINR(ob.price) } } } : x)) };
    const r = evaluate(alt).ranked[0];
    if (r && r.option.id === o.id) out.push(`At ${esc(fmtINR(ob.price))} on ${esc(ob.store)}, ${esc(o.name)} would come first. Use that price on the Options tab to see it.`);
  }
  return out.map((t) => `<p class="small where-buy">${icon("tag", "s")}<span>${t}</span></p>`).join("");
}

function viewOptions() {
  const d = S.decision;
  let scores = {};
  try { for (const r of evaluate(d).ranked) if (r.total != null) scores[r.option.id] = r.total; } catch (e) { scores = {}; }
  const showScores = d.options.length >= 2 && d.setupComplete;
  const cards = d.options.map((o, i) => {
    const miss = missingCore(o, d.category);
    if (S.editing === o.id) {
      return `<div class="card stack-s">${editForm(o, o.id)}<div class="row"><button class="primary" data-act="save-edit" data-id="${o.id}">Save</button><button data-act="cancel-edit">Cancel</button>
        ${S.ai.enabled && miss.length && d.category === "laptop" ? `<span class="faint small">Re-capture the page to use AI fill.</span>` : ""}</div></div>`;
    }
    const open = !!S.openCards[o.id];
    const best = bestSameOffer(o);
    const lower = best && o.attrs.price && best.price < o.attrs.price.value ? best : null;
    const warn = (o.fitWarnings || []).length > 0;
    const sc = showScores && scores[o.id] != null ? scores[o.id] : null;
    const head = `<button class="opt-head" data-act="toggle-card" data-id="${o.id}" aria-expanded="${open}">
        <span class="badge" aria-hidden="true">${esc(String(o.host || "?").replace(/^www\./, "").charAt(0))}</span>
        <span class="opt-main"><span class="opt-title">${esc(o.name)}</span>
          <span class="opt-sub">${o.attrs.price ? `<span class="opt-price">${esc(o.attrs.price.display)}</span>` : `<span class="faint">No price</span>`}<span class="host">${esc(String(o.host || "").replace(/^www\./, ""))}</span>${lower ? `<span class="lowest">${esc(fmtINR(lower.price))} at ${esc(lower.store)}</span>` : ""}${warn ? `<span class="warn-dot" title="Has a warning">${icon("alert", "s")}</span>` : ""}${READING.has(o) ? `<span class="spinner"></span>` : ""}</span></span>
        ${sc != null ? `<span class="opt-score">${sc.toFixed(1)}</span>` : ""}
        <span class="chev">${icon("chevronDown", "s")}</span></button>`;
    if (!open) return `<div class="card opt-card${READING.has(o) ? " is-reading" : ""}">${head}</div>`;
    return `<div class="card opt-card open stack-s${READING.has(o) ? " is-reading" : ""}">${head}
      <div class="opt-body stack-s">
      ${o.attrs.price ? `<div class="price">${esc(o.attrs.price.display)} ${prov(o.attrs.price.provenance, o.attrs.price.source)}${o.attrs.price.store ? ` <span class="host">at ${esc(o.attrs.price.store)}</span>` : ""}<span class="host"> · added ${esc(timeAgo(o.capturedAt))}</span></div>` : ""}
      <p class="small muted opt-full" title="${esc(o.fullName || o.name)}">${esc(o.fullName || o.name)}</p>
      <div class="chips">${specChips(o, d.category)}</div>
      ${READING.has(o) ? readingSkeleton("Reading this page for the things you care about") : ""}
      ${priceBlock(o)}
      ${o.notes ? `<p class="small muted">Note: ${esc(o.notes)}</p>` : ""}
      ${warn ? `<div class="fit-warnings stack-s">${o.fitWarnings.map((x) => `<p class="small fit-warning" data-kind="${x.kind}">${esc(x.text)}${x.ai ? " " + prov("ai") : ""}</p>`).join("")}</div>` : ""}
      ${miss.length ? `<p class="small faint">Missing: ${esc(miss.join(", "))}</p>` : ""}
      <div class="row opt-actions"><a class="sm" href="${esc(o.url)}" target="_blank" rel="noopener">${icon("external", "s")}Open page</a><div class="spacer"></div><button class="sm ghost" data-act="edit" data-id="${o.id}">${icon("edit", "s")}Edit</button><button class="sm ghost" data-act="remove" data-id="${o.id}">${icon("trash", "s")}Remove</button></div>
      </div>
    </div>`;
  }).join("");
  const anyOpen = d.options.some((o) => S.openCards[o.id]);
  const toolbar = d.options.length ? `<div class="opt-toolbar"><span class="small muted">${d.options.length} option${d.options.length > 1 ? "s" : ""}</span><div class="spacer"></div>${d.options.length > 1 ? `<button class="sm ghost" data-act="cards-all" data-open="${anyOpen ? "0" : "1"}">${anyOpen ? "Collapse all" : "Expand all"}</button>` : ""}${d.options.length >= 2 ? `<button class="sm" data-act="view" data-view="compare">${icon("columns", "s")}Compare ${d.options.length}</button>` : ""}</div>` : "";
  return `
    ${d.options.length ? toolbar + `<div class="opt-list">${cards}</div>` : (S.pending ? "" : `<div class="empty stack-s">${icon("inbox")}<p>No options yet.</p><p class="small">Open a page for one option (a product, a hotel, a listing) and click "Add to compare". You can also right-click a page, or press Alt+Shift+D.</p></div>`)}
    ${accessCard()}
    ${pendingCard()}
    <p class="faint small">Saved only in this browser. Nothing is sent anywhere unless AI is turned on.</p>
    <div class="bottom-bar"><p class="bar-label">On this tab</p><div class="bar-row"><button class="block" data-act="quick-price">${icon("tag")}Find best price</button><button class="primary block" data-act="capture">${icon("plus")}Add to compare</button></div><p class="hint">Adding to “${esc(d.title)}” · or press Alt+Shift+D on any page</p></div>`;
}

// ---------- standalone price check (no decision needed) ----------
function renderQuick() {
  const q = S.quick, o = q.option;
  const flight = flightApplies(o), hotel = !flight && hotelApplies(o);
  const canCheck = flight || hotel || !!o.attrs.price;
  const busy = S.priceBusy[o.id];
  const pc = o.priceCheck;
  const W = flight ? { same: "Same flight", sites: "sites", none: "This flight wasn't found on other sites" }
    : hotel ? { same: "Same hotel and dates", sites: "sites", none: "No listing of this hotel found on other sites" } : { same: "Same model", sites: "stores", none: "No same-model listing found on other stores" };
  const home = flight ? flightSiteOf(o.host) : hotel ? hotelSiteOf(o.host) : storeOfHost(o.host);
  const targets = (flight ? FLIGHT_SITES : hotel ? HOTEL_TARGETS : STORES).filter((x) => x !== home);
  const here = o.attrs.price ? o.attrs.price.value : null;
  let body = "";
  if (!canCheck) {
    body = `<div class="card warn stack-s"><p><b>No price found on this page.</b> Open a product page (not a search or list page) and try again.</p></div>`;
  } else if (busy) {
    const done = Object.values(busy).filter((x) => x !== "checking").length;
    body = `<div class="offer-strip"><span class="spinner"></span><span>Checking ${esc(targets.map((x) => x.name).join(", "))} (${done} of ${targets.length} done)</span></div>${readingSkeleton("Searching other " + W.sites + " for the same " + (flight ? "flight" : hotel ? "hotel" : "model"))}`;
  } else if (pc) {
    const best = bestSameOffer(o);
    const cheaper = best && here != null && best.price < here;
    const verdict = cheaper
      ? `<div class="verdict good stack-s"><p class="small">${icon("tag", "s")}Lower price found</p><div class="row"><div class="big">${esc(fmtINR(best.price))}</div><div class="spacer"></div><a class="open-best" href="${esc(best.url)}" target="_blank" rel="noopener">${icon("external", "s")}Open ${esc(best.store)}</a></div><p class="small">at ${esc(best.store)}, ${esc(fmtINR(here - best.price))} less than this page. ${esc(W.same)}.</p></div>`
      : best ? `<div class="verdict good stack-s"><p class="small">${icon("check", "s")}This page has the best price</p><div class="big">${esc(o.attrs.price.display)}</div><p class="small">${best.price === here ? `Same price at ${esc(best.store)}.` : `Next best is ${esc(fmtINR(best.price))} at ${esc(best.store)}.`}</p></div>`
      : `<div class="verdict stack-s"><p class="small">${icon("search", "s")}${esc(W.none)}</p><p class="small muted">Listings that only look similar are shown below, but they never count as a lower price.</p></div>`;
    const order = Object.entries(pc.stores).sort((a, b) => ((a[1].offer && a[1].offer.price) || 1e12) - ((b[1].offer && b[1].offer.price) || 1e12));
    const rows = order.map(([, e]) => {
      if (e.status === "failed") return `<p class="small fit-warning">Couldn't read ${esc(e.name)}${/human check/.test(e.error || "") ? ", it asked for a human check" : ""}. <a href="${esc(e.searchUrl)}" target="_blank" rel="noopener">Open the search there</a></p>`;
      if (!e.offer) return `<div class="offer"><div class="offer-main"><b>${esc(e.name)}</b><span class="faint small">${esc(e.note || "No match")}</span></div><div class="row small"><a href="${esc(e.searchUrl)}" target="_blank" rel="noopener">See the search there</a></div></div>`;
      const f = e.offer, same = f.match === "same";
      const dlt = here == null ? null : f.price - here;
      return `<div class="offer"><div class="offer-main"><b>${esc(e.name)}</b>${same && best && f.price === best.price && cheaper ? ` <span class="lowest">Lowest</span>` : ""}<span class="offer-price">${esc(fmtINR(f.price))}</span></div>
        <p class="small muted offer-title" title="${esc(f.title)}">${esc(f.title)}</p>
        <div class="row wrap small">${same ? `<span class="match same">${icon("check", "s")}${f.ai ? `${W.same}, per Gemini` : W.same}</span>` : `<span class="match maybe">${icon("alert", "s")}Similar, not confirmed: ${esc(f.reason || "check the listing")}</span>`}${dlt == null ? "" : dlt === 0 ? `<span class="diff">same price</span>` : `<span class="diff ${dlt > 0 ? "up" : "down"}">${dlt > 0 ? "+" : "−"}${esc(fmtINR(Math.abs(dlt)))}</span>`}<span class="spacer"></span><a class="sm" href="${esc(f.url)}" target="_blank" rel="noopener">${icon("external", "s")}Open</a></div></div>`;
    }).join("");
    body = `${verdict}<h3 class="sec">On other ${W.sites}</h3><div class="card offers">${rows}
      <div class="row small faint"><span>Checked ${esc(timeAgo(pc.checkedAt))}. ${pc.kind === "hotel" && pc.stay ? `${esc(stayLine(pc.stay))}, before taxes and fees.` : pc.kind === "flight" ? "Fares as listed in search results." : "Listed prices only, without bank or coupon offers."}</span><span class="spacer"></span><button class="sm ghost" data-act="price-check" data-id="${o.id}">${icon("refresh", "s")}Refresh</button></div></div>`;
  }
  const addLabel = S.decision ? `Add to “${esc(S.decision.title)}”` : "Start a comparison with this";
  app.innerHTML = `
    ${topbar("Best price", `<button class="ghost" data-act="quick-back">Back</button>`, true)}
    <div class="pad stack quick">
      <div class="card stack-s"><div class="row"><span class="badge" aria-hidden="true">${esc(String(o.host || "?").replace(/^www\./, "").charAt(0))}</span><span class="host">You're on ${esc(storeNameOf(o))}</span></div>
        <div class="option-name">${esc(o.name)}</div>
        ${o.attrs.price ? `<div class="price">${esc(o.attrs.price.display)} <span class="host">on this page</span></div>` : ""}</div>
      ${body}
      <div class="card stack-s"><p class="small muted">Want to weigh it against other ${flight ? "flights" : hotel ? "hotels" : "models"} too?</p><button class="block" data-act="quick-add">${icon("columns")}${addLabel}</button></div>
    </div>`;
}
// Plain-language explanation when most criteria came back empty for some options.
function mostlyMissingNote(d, ev) {
  const manual = ev.crits.filter((c) => c.kind === "manual");
  if (manual.length && !S.ai.enabled) {
    return `<div class="card warn stack-s"><p><b>AI is off, so only price and rating are read from the pages.</b></p>
      <p class="small">${esc(manual.map((c) => c.label).join(", "))} can't be filled in automatically without a Gemini key. Score them yourself from 0 to 10 in the table below, or add a key in Settings and they'll be read from the pages you've already saved.</p>
      <div class="row"><button data-act="settings">Add a Gemini key</button></div></div>`;
  }
  const fail = S.ai.enabled && lastAiFailure();
  if (fail && ev.rows.some((r) => ev.crits.some((c) => c.kind === "ai" && !r.per[c.id]))) {
    return `<div class="card warn stack-s"><p><b>Gemini isn't answering, so these fields couldn't be filled.</b></p>
      <p class="small">Last error: ${esc(fail.error || "unknown")}. This usually means the key is wrong or not yet active, or the model name isn't available to it. Open Settings and use Test connection.</p>
      <div class="row"><button data-act="settings">Open Settings</button><button data-act="fill-all">Try again</button></div></div>`;
  }
  // Rows the person scores themselves aren't "missing" from the pages.
  const crits = ev.crits.filter((c) => c.id !== "price" && c.kind !== "manual");
  if (crits.length < 3) return "";
  const bad = ev.rows.filter((r) => crits.filter((c) => !r.per[c.id]).length >= crits.length * 0.6);
  if (!bad.length) return "";
  const names = bad.map((r) => `“${r.option.name}”`).join(", ");
  const mismatch = bad.some((r) => (r.option.fitWarnings || []).some((x) => x.kind === "goal"));
  let cause;
  if (mismatch) cause = `These pages don't seem to be about what “${d.title}” is comparing, so they don't mention those things. If you meant to compare them, start a new decision for them (More, then Start a new decision).`;
  else if (bad.length === ev.rows.length) cause = `None of the pages mention most of your criteria. Either the pages are a different kind of option from what “${d.title}” is set up for, or the criteria need changing on the Priorities tab.`;
  else cause = isAiGeneral() ? "Those pages may not state these things, or hadn't finished loading. Try Fill missing values with AI, or enter values with Edit on the Options tab." : "Those pages don't state these things in a form the extension can read. Enter values with Edit on the Options tab.";
  return `<div class="card warn stack-s"><p><b>Most of what you care about wasn't found for ${esc(names)}.</b></p><p class="small">${esc(cause)}</p></div>`;
}

function viewCompare() {
  const d = S.decision;
  if (d.options.length < 1) return `<div class="empty">Add at least two options to compare them.</div>`;
  const ev = evaluate(d);
  const best = bestPerCriterion(ev);
  const opts = d.options;
  const head = `<tr><th></th>${opts.map((o) => `<th><div class="option-name small">${esc(o.name.length > 48 ? o.name.slice(0, 46) + "…" : o.name)}</div><span class="host">${esc(o.host)}</span></th>`).join("")}</tr>`;
  const allCrits = d.criteria;
  const critRows = allCrits.filter((c) => c.weight > 0).map((c) => {
    const cells = opts.map((o) => {
      const r = ev.rows.find((x) => x.option.id === o.id);
      const s = r.per[c.id];
      if (c.kind === "manual") {
        const v = o.manualScores[c.id] ?? "";
        return `<td class="${best[c.id] === o.id ? "best" : ""}"><input type="number" min="0" max="10" step="1" data-manual="${c.id}" data-id="${o.id}" value="${esc(v)}" placeholder="0-10"></td>`;
      }
      if (!s) {
        if (READING.has(o)) return `<td><span class="skel-cell" role="status" aria-label="Reading"></span></td>`;
        if (c.kind === "ai" && !o.aiReadAt && !(o.aiValues && Object.keys(o.aiValues).length)) return `<td><span class="not-read" title="This page hasn't been read by AI yet">Not read yet</span></td>`;
        return `<td><span class="none" title="Looked for, but not on the page">Not found</span></td>`;
      }
      return `<td class="${best[c.id] === o.id ? "best" : ""}" title="${esc(s.source || "")}"><span class="val">${esc(s.basis || "")}</span> ${prov(s.provenance, s.source)}${c.id === "price" && o.attrs.price && o.attrs.price.store ? `<br><span class="host">${esc(o.attrs.price.store)}</span>` : ""}</td>`;
    }).join("");
    return `<tr><th>${esc(c.label)}<span class="w">${esc(WEIGHT_LABELS[c.weight])}</span></th>${cells}</tr>`;
  }).join("");
  // Info rows: attributes not used by any active criterion.
  const info = attrDefs(d.category).filter((a) => opts.some((o) => o.attrs[a.id])).filter((a) => !allCrits.some((c) => c.weight > 0 && ((LAPTOP_CRITERIA.find((x) => x.id === c.id) || {}).attr === a.id || c.id === a.id)));
  const infoRows = info.map((a) => `<tr><th>${esc(a.label)}</th>${opts.map((o) => o.attrs[a.id] ? `<td>${esc(o.attrs[a.id].display)} ${prov(o.attrs[a.id].provenance, o.attrs[a.id].source)}</td>` : `<td><span class="none">—</span></td>`).join("")}</tr>`).join("");
  const flags = `<tr><th>Constraints</th>${opts.map((o) => { const r = ev.rows.find((x) => x.option.id === o.id); return `<td>${r.issues.length ? r.issues.map((i) => `<span class="flag">${esc(i)}</span>`).join(" ") : `<span class="faint">OK</span>`}</td>`; }).join("")}</tr>`;
  return `
    <p class="muted small">Your priorities, side by side. Highlighted cells are the best option for that row. No overall winner is picked here; ask for that with "Help me decide".</p>
    ${mostlyMissingNote(d, ev)}
    <div class="table-wrap"><table class="cmp">
      <thead>${head}</thead>
      <tbody>
        ${critRows}
        ${(d.budgetMax || d.osPreference) ? flags : ""}
        ${infoRows ? `<tr class="section"><th colspan="${opts.length + 1}">Other details</th></tr>${infoRows}` : ""}
      </tbody>
    </table></div>
    <div class="legend">${["verified", "inferred", "ai", "user", ...(opts.some((o) => o.attrs.price && o.attrs.price.provenance === "store") ? ["store"] : [])].map((p) => `<span>${prov(p)} ${esc(PROV_HELP[p])}</span>`).join("")}</div>
    ${isAiGeneral() && opts.some((o) => aiCriteria().some((c) => !(o.aiValues && o.aiValues[c.id]))) ? `<button class="block" data-act="fill-all" ${S.busy.extract ? "disabled" : ""}>${S.busy.extract ? '<span class="spinner"></span>Reading pages' : "Fill missing values with AI"}</button>` : ""}
    ${aiCriteria().length ? `<p class="faint small">Judgment rows (scored out of 10) are Gemini's reading of each page against your needs. Change any value with Edit on the Options tab.</p>` : ""}
    <div class="bottom-bar"><button class="primary block" data-act="decide" ${opts.length < 2 ? "disabled" : ""}>${icon("balance")}Help me decide</button></div>
    ${opts.length < 2 ? `<p class="faint small">Add one more option to get a recommendation.</p>` : ""}`;
}

function viewPriorities() {
  const d = S.decision;
  const helpFor = (id) => (d.criteria.find((c) => c.id === id) || {}).help || (LAPTOP_CRITERIA.find((c) => c.id === id) || {}).help || (id === "price" ? "Cheaper scores higher." : id === "rating" ? "Average customer rating on the store page." : "You score each option from 0 to 10 in the Compare tab.");
  return `
    <div class="stack-s">
      <label class="field"><span>Budget (maximum)</span><input type="text" data-budget value="${esc(d.budgetMax || "")}" placeholder="e.g. 70000"></label>
      ${d.category === "laptop" ? `<div class="row small muted"><span>Operating system:</span>
        ${[["", "Any"], ["windows", "Windows"], ["mac", "macOS"]].map(([v, l]) => `<button class="chip ${(d.osPreference || "") === v ? "on" : ""}" data-act="os" data-os="${v}">${l}</button>`).join("")}</div>` : ""}
    </div>
    <div>
      <h3>How much does each thing matter?</h3>
      <p class="small faint">The recommendation is a weighted score from these settings. Changing them changes the result immediately.</p>
      ${d.criteria.map((c) => `
        <div class="crit">
          <div class="row"><b>${esc(c.label)}</b>${c.kind === "manual" ? ` <span class="prov user">You score</span>` : ""}${c.kind === "ai" ? ` <span class="prov ai" title="Suggested by Gemini; values are read from each page">AI</span>` : ""}<div class="spacer"></div><span class="wlabel" id="wl_${c.id}">${esc(WEIGHT_LABELS[c.weight])}</span>
            ${c.kind !== "auto" ? `<button class="ghost small" data-act="remove-crit" data-id="${c.id}" aria-label="Remove">Remove</button>` : ""}</div>
          <input type="range" min="0" max="5" step="1" value="${c.weight}" data-weight="${c.id}" aria-label="${esc(c.label)} importance">
          <p class="small faint">${esc(helpFor(c.id))}</p>
        </div>`).join("")}
    </div>
    <div class="row"><input type="text" id="newcrit" placeholder="${isAiGeneral() ? "Add something else that matters (AI will read it from pages)" : "Add something else that matters (you'll score it)"}"><button data-act="add-crit">Add</button></div>
    ${d.description ? `<details><summary>What you told me</summary><p class="small muted" style="margin-top:6px">${esc(d.description)}</p></details>` : ""}`;
}

function viewDecide() {
  const d = S.decision;
  if (d.options.length < 2) return `<div class="empty">Add at least two options, then I can recommend one.</div>`;
  const ev = evaluate(d);
  const ex = explain(d, ev);
  const rec = d.recommendation;
  const stale = rec && rec.sig !== signature(d);
  const ranks = ev.ranked.map((r, i) => `
    <div class="rank ${i === 0 && !r.issues.length ? "first" : ""}">
      <div class="pos">${i + 1}</div>
      <div style="flex:1;min-width:0" class="stack-s">
        <div class="row"><div class="option-name" style="flex:1;min-width:0">${esc(r.option.name)}</div><div class="score">${r.total == null ? "–" : r.total.toFixed(1)}<span class="faint small">/10</span></div></div>
        <div class="bar"><i style="width:${r.total == null ? 0 : r.total * 10}%"></i></div>
        <div class="row wrap small">${r.option.attrs.price ? `<span>${esc(r.option.attrs.price.display)}</span>` : ""}<span class="host">${esc(r.option.attrs.price && r.option.attrs.price.store ? r.option.attrs.price.store : r.option.host)}</span>
          ${r.issues.map((x) => `<span class="flag">${esc(x)}</span>`).join(" ")}</div>
        ${r.coverage < 0.999 ? `<p class="rank-note" title="Missing values count as an average 5/10. Based on data for ${Math.round(r.coverage * 100)}% of your priorities.">Not found: ${esc(r.missing.join(", ").toLowerCase())} (counted as 5/10)</p>` : ""}
      </div>
    </div>`).join("");

  let why = "";
  if (ex) {
    const name = esc(ex.top.option.name), other = esc(ex.second.option.name);
    // One compact row per criterion: label and scores on one line, the two values below, each clamped to one line.
    const val = (x) => String(x.basis || "").replace(/\s*·\s*\d+(\.\d+)?\/10\s*$/, "") || "–";
    const sc = (x) => (Math.round(x.score * 10) / 10).toString();
    const row = (w, good) => `<div class="why-row">
        <div class="why-head"><span class="why-crit">${esc(w.crit.label)}</span><span class="why-sc ${good ? "up" : "down"}">${sc(w.a)} vs ${sc(w.b)}</span></div>
        <p class="why-val" title="${esc(ex.top.option.name)}: ${esc(val(w.a))}"><span class="who">This</span>${prov(w.a.provenance)} ${esc(val(w.a))}</p>
        <p class="why-val faint" title="${esc(ex.second.option.name)}: ${esc(val(w.b))}"><span class="who">Other</span>${esc(val(w.b))}</p>
      </div>`;
    why = `<div class="card why stack-s">
      <h3>${ex.closeCall ? "It's a close call" : "Why it comes first"}</h3>
      <p class="why-sub">Compared with ${other}</p>
      ${ex.top.issues.length ? `<p class="small" style="color:var(--warn)">Every option breaks one of your constraints, so this ranking is by score only.</p>` : ""}
      ${ex.wins.length ? `<p class="why-label">Better on</p>${ex.wins.map((w) => row(w, true)).join("")}` : ""}
      ${ex.losses.length ? `<p class="why-label">What you give up</p>${ex.losses.map((w) => row(w, false)).join("")}` : ""}
      ${ex.flip ? `<p class="small muted">If ${esc(ex.flip.crit.label.toLowerCase())} mattered most to you, ${esc(ex.flip.winner.name)} would come out ahead.</p>` : `<p class="small muted">The result holds even if you raise any single priority to the top.</p>`}
    </div>`;
  }

  let aiBlock = "";
  if (S.ai.enabled) {
    if (S.busy.rec) aiBlock = `<div class="card">${readingSkeleton("Writing an explanation from these scores")}</div>`;
    else if (rec && rec.ai && !stale) {
      const a = rec.ai;
      const list = (t, arr) => (Array.isArray(arr) && arr.length ? `<p class="small"><b>${t}</b></p><ul class="tight">${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
      aiBlock = `<div class="card ai-card stack-s"><div class="ai-label">${icon("spark", "s")}Written by AI from the scores above</div>
        <p>${esc(a.summary || "")}</p>${list("Reasons", a.reasons)}${list("Trade-offs", a.tradeoffs)}${list("Check before buying", a.checkBeforeBuying)}
        <p class="faint small">The ranking itself comes from your priorities, not from the AI.</p></div>`;
    } else {
      aiBlock = `<div class="card stack-s">${rec && rec.error && !stale ? `<p class="small" style="color:var(--danger)">AI explanation failed: ${esc(rec.error)}</p>` : ""}
        ${stale ? `<p class="small muted">Your priorities or options changed since the last explanation.</p>` : ""}
        <button data-act="ai-explain">${stale || (rec && rec.error) ? "Rewrite explanation with AI" : "Explain in plain words (AI)"}</button></div>`;
    }
  }

  const top = ev.ranked[0];
  return `
    <p class="muted small">Ranked by your priorities (see the Priorities tab). Options that break a constraint go to the bottom. You make the final call.</p>
    ${top && !top.issues.length && top.total != null ? `<div class="verdict stack-s">
      <div class="kicker">Best fit for your priorities</div>
      <div class="row" style="align-items:flex-end;gap:12px"><div class="win" style="flex:1;min-width:0">${esc(top.option.name)}</div><div class="big">${top.total.toFixed(1)}<small>/10</small></div></div>
      <p class="small muted">${top.option.attrs.price ? esc(top.option.attrs.price.display) + " · " : ""}${esc(top.option.attrs.price && top.option.attrs.price.store ? top.option.attrs.price.store : top.option.host)}</p>
      ${whereToBuy(d, top)}
    </div>` : ""}
    <div class="card">${ranks}</div>
    ${why}
    ${aiBlock}
    <div class="row wrap">
      <button data-act="view" data-view="priorities">Adjust priorities</button>
      ${top ? `<button data-act="choose" data-id="${top.option.id}">I chose ${esc(top.option.name.split(" ").slice(0, 3).join(" ").replace(/[,;:\-]+$/, ""))}</button>` : ""}
    </div>`;
}

function renderSettings() {
  const s = S.settings;
  app.innerHTML = `
    ${topbar("Settings", `<button class="ghost" data-act="back">Done</button>`, true)}
    <div class="pad stack settings">
      <div class="stack-s">
        <h3>Appearance</h3>
        <div class="seg" role="group" aria-label="Theme">${[["system", "monitor", "System"], ["light", "sun", "Light"], ["dark", "moon", "Dark"]].map(([v, ic, l]) => { const on = (window.DCTheme ? window.DCTheme.get() : "system") === v; return `<button class="${on ? "on" : ""}" aria-pressed="${on}" data-act="theme-set" data-theme="${v}">${icon(ic, "s")}${l}</button>`; }).join("")}</div>
      </div>
      <div class="stack-s">
        <h3>Gemini API key</h3>
        <p class="small muted">Optional. With a key, I use Gemini to understand your description, fill gaps in product details, and explain recommendations in plain words. Rankings never depend on it. Get a key at aistudio.google.com.</p>
        <div class="row"><input type="password" id="k" value="${esc(s.geminiApiKey || "")}" placeholder="${S.ai.source === "config.js" ? "Using the key from config.js" : "Paste your key"}" autocomplete="off"><button data-act="toggle-key">Show</button></div>
        <label class="field"><span>Model</span><input type="text" id="m" value="${esc(s.geminiModel || "")}" placeholder="Automatic (currently ${esc(S.ai.model)})"></label>
        <div class="row"><button class="primary" data-act="save-settings">Save</button><button data-act="test-ai" ${S.busy.test ? "disabled" : ""}>${S.busy.test ? '<span class="spinner"></span>Testing' : "Test connection"}</button></div>
        ${S.busy.test ? `<div class="conn-card testing"><span class="conn-icon"><span class="spinner"></span></span><div><b>Testing the connection</b><p class="small muted">Asking Gemini a tiny question</p></div></div>` : S.testResult ? `<div class="conn-card ${S.testResult.ok ? "ok" : "bad"}" role="status"><span class="conn-icon">${icon(S.testResult.ok ? "check" : "alert")}</span><div><b>${S.testResult.ok ? "Connected to Gemini" : "Not connected"}</b><p class="small">${esc(S.testResult.msg)}</p></div></div>` : ""}
        <p class="small">${aiStatusLine()}</p>
        ${aiTimings.length ? `<p class="small faint">Recent AI calls: ${aiTimings.slice(0, 5).map((t) => `${esc(t.task)} ${(t.ms / 1000).toFixed(1)}s${t.ok ? "" : " (failed)"}`).join(", ")}</p>` : ""}
        ${lastAiFailure() ? `<p class="small fit-warning">Last error from Gemini: ${esc(lastAiFailure().error || "unknown")}</p>` : ""}
        ${S.settingsMsg ? `<p class="small">${esc(S.settingsMsg)}</p>` : ""}
        <p class="small faint">The key is stored only in this browser profile and is sent only to Google's Gemini API. When AI is on, the product details you capture and your decision description are sent to Gemini.</p>
      </div>
      <div class="stack-s">
        <h3>Prices on other stores</h3>
        <label class="row small"><input type="checkbox" data-act="toggle-autoprice" ${s.autoPriceCheck ? "checked" : ""}> Check other stores automatically when I add a product</label>
        <p class="small faint">Off by default. Without it, use "Check other stores" on an option. Searches Amazon.in, Flipkart, Croma, Reliance Digital and Vijay Sales from this browser; listed prices only, without bank or coupon offers. For hotels it checks Booking.com and Agoda for the same dates and guests; for flights, MakeMyTrip, Cleartrip, Skyscanner and Wego for the same flight number and date.</p>
      </div>
      <div class="stack-s">
        <h3>Your data</h3>
        <p class="small muted">Decisions are saved only in this browser.</p>
        <div class="row wrap">${S.decision ? `<button data-act="export">Export current decision</button>` : ""}<button class="danger" data-act="wipe">Delete all decisions</button></div>
      </div>
      <p class="faint small">Decision Companion 0.3.0</p>
    </div>`;
}

function renderArchive() {
  app.innerHTML = `
    ${topbar("Past decisions", `<button class="ghost" data-act="back">Back</button>`, true)}
    <div class="pad stack">
      ${S.archive.map((d) => {
        const chosen = d.options.find((o) => o.id === d.chosenOptionId);
        return `<div class="card stack-s"><div class="row"><b>${esc(d.title)}</b><div class="spacer"></div><span class="faint small">${esc(timeAgo(d.closedAt))}</span></div>
          <p class="small muted">${d.options.length} option${d.options.length === 1 ? "" : "s"}${chosen ? ` · chose ${esc(chosen.name)}` : ""}</p>
          <div class="row"><button class="ghost" data-act="reopen" data-id="${d.id}">Reopen</button></div></div>`;
      }).join("") || `<div class="empty">No past decisions.</div>`}
    </div>`;
}

function bindWorkspaceInputs() {
  app.querySelectorAll("[data-weight]").forEach((r) => {
    r.addEventListener("input", () => { const l = document.getElementById("wl_" + r.dataset.weight); if (l) l.textContent = WEIGHT_LABELS[+r.value]; });
    r.addEventListener("change", async () => {
      const c = S.decision.criteria.find((x) => x.id === r.dataset.weight); c.weight = +r.value; await save();
    });
  });
  const b = app.querySelector("[data-budget]");
  if (b) b.addEventListener("change", async () => { S.decision.budgetMax = parseBudget(b.value) || (+b.value.replace(/[^\d.]/g, "") || null); await save(); toast("Budget updated."); });
  app.querySelectorAll("[data-manual]").forEach((inp) => inp.addEventListener("change", async () => {
    const o = S.decision.options.find((x) => x.id === inp.dataset.id);
    const v = inp.value === "" ? null : Math.max(0, Math.min(10, +inp.value));
    if (v == null) delete o.manualScores[inp.dataset.manual]; else o.manualScores[inp.dataset.manual] = v;
    await save(); render();
  }));
}

// ---------- actions ----------
const actions = {
  async start() {
    const text = document.getElementById("desc").value;
    S.busy.start = true; render();
    try { await startFromDescription(text); S._descDraft = ""; } finally { S.busy.start = false; render(); }
  },
  "toggle-card"(el) { S.openCards[el.dataset.id] = !S.openCards[el.dataset.id]; render(); },
  "cards-all"(el) { const on = el.dataset.open === "1"; S.openCards = {}; if (on) for (const o of S.decision.options) S.openCards[o.id] = true; render(); },
  async "quick-price"() {
    const r = await captureActiveTab();
    if (r.status === "needs-access") { S.needsAccess = true; S.accessFor = "quick"; render(); return; }
    S.needsAccess = false;
    if (r.status !== "ok" || !r.raw) { toast(r.error || "Couldn't read this page."); return; }
    const option = normalize(r.raw, looksLikeLaptop(r.raw) ? "laptop" : "general");
    option.id = uid("q");
    S.quick = { option, raw: r.raw, back: S.screen };
    S.screen = "quick";
    render();
    if (flightApplies(option) || hotelApplies(option) || option.attrs.price) runPriceCheck(option.id);
  },
  "quick-back"() { const back = S.quick && S.quick.back; S.quick = null; S.screen = back === "quick" || !back ? "main" : back; render(); },
  async "quick-add"() {
    const q = S.quick; if (!q) return;
    S.quick = null; S.screen = "main";
    await handleCaptureResult({ status: "ok", raw: q.raw });
    if (S.pending && q.option.priceCheck) S.pending.option.priceCheck = q.option.priceCheck;
    render();
  },
  async capture() {
    S.busy.capture = true;
    const r = await captureActiveTab();
    S.busy.capture = false;
    if (r.status === "needs-access") { S.needsAccess = true; render(); return; }
    S.needsAccess = false;
    await handleCaptureResult(r);
    render();
  },
  async "grant-access"() {
    // permissions.request must be the first call inside the click, or Chrome ignores it.
    const ok = await chrome.permissions.request({ origins: ["https://*/*", "http://*/*"] }).catch(() => false);
    S.needsAccess = false;
    const forQuick = S.accessFor === "quick"; S.accessFor = null;
    if (!ok) { toast("No problem. You can still add pages by right-clicking them and choosing \"Add this page to my decision\"."); render(); return; }
    if (forQuick) { await actions["quick-price"](); return; }
    await actions.capture();
  },
  "dismiss-access"() { S.needsAccess = false; render(); },
  "price-check"(el) { runPriceCheck(el.dataset.id); },
  "price-toggle"(el) { S.offersOpen[el.dataset.id] = !S.offersOpen[el.dataset.id]; render(); },
  async "use-price"(el) { usePrice(el.dataset.id, el.dataset.store); await save(); render(); },
  async "offer-option"(el) { addOfferAsOption(el.dataset.id, el.dataset.store); await save(); render(); },
  async "toggle-autoprice"(el) { S.settings.autoPriceCheck = !!el.checked; await chrome.storage.local.set({ settings: S.settings }); },
  settings() { S.screen = "settings"; S.menu = false; S.settingsMsg = ""; render(); },
  archive() { S.screen = "archive"; S.menu = false; render(); },
  back() { S.screen = "main"; render(); },
  menu() { S.menu = S.menu === "more" ? false : "more"; S.confirmNew = false; render(); },
  "title-menu"() { S.menu = S.menu === "title" ? false : "title"; S.confirmNew = false; render(); },
  "cancel-new"() { S.confirmNew = false; render(); },
  theme() { if (window.DCTheme) window.DCTheme.toggle(); render(); },
  "theme-set"(el) { if (window.DCTheme) window.DCTheme.set(el.dataset.theme); render(); },
  view(el) { S.view = el.dataset.view; S.menu = false; render(); },
  pick(el) {
    const l = el.dataset.label, list = S.setupDraft.picked;
    const i = list.indexOf(l);
    if (i >= 0) list.splice(i, 1); else list.push(l);
    render();
  },
  "add-custom"() {
    const v = (S.setupDraft.custom || "").trim();
    if (!v) return;
    addCustomSuggestion(v);
    render();
    const el = app.querySelector('[data-setup="custom"]'); if (el) el.focus();
  },
  toggle(el) {
    const list = S.setupDraft[el.dataset.list];
    const i = list.indexOf(el.dataset.id);
    if (i >= 0) list.splice(i, 1); else list.push(el.dataset.id);
    if (el.dataset.list === "mustHaves") {
      if (el.dataset.id === "windows" && i < 0) S.setupDraft.mustHaves = list.filter((x) => x !== "mac");
      if (el.dataset.id === "mac" && i < 0) S.setupDraft.mustHaves = list.filter((x) => x !== "windows");
    }
    render();
  },
  async "finish-setup"() { S.busy.setup = true; render(); try { await finishSetup(); } finally { S.busy.setup = false; } await save(); render(); },
  async "cancel-setup"() {
    if (S.decision.options.length) { S.setupDraft = null; render(); return; }
    S.decision = null; S.setupDraft = null; await save(); render();
  },
  "open-setup"() {
    const d = S.decision;
    if (!d.questions || !d.questions.length) d.questions = localUnderstand(d.category === "laptop" ? "laptop" : "").questions;
    S.setupDraft = { uses: [...(d.answers.uses || [])], mustHaves: [...(d.answers.mustHaves || [])], dealbreakers: "", budget: d.budgetMax || "" };
    if (d.category !== "laptop") {
      prepareCriteriaChoices(topicsOf([d.title, d.description, ...d.options.map((o) => o.name)].join(" | ")));
      render();
      if (S.ai.enabled) refineSetupInBackground(d);
      return;
    }
    render();
  },
  "edit-pending"() { S.pending.editing = true; render(); },
  "discard-pending"() { S.pending = null; render(); },
  async "ai-pending"() { await aiFillGaps(S.pending.option, S.pending.raw); },
  async "confirm-pending"() {
    const p = S.pending;
    if (p.editing) readEditForm("pending", p.option);
    const keep = [...(p.warnings || []), ...(p.aiWarnings || [])].filter((x) => x.kind !== "budget");
    if (keep.length) p.option.fitWarnings = keep;
    if (p.duplicateOf) {
      const i = S.decision.options.findIndex((o) => o.id === p.duplicateOf);
      const old = S.decision.options[i];
      // Keep the person's own edits and scores; refresh everything read from the page.
      Object.entries(old.attrs).forEach(([k, v]) => { if (v.provenance === "user") p.option.attrs[k] = v; });
      Object.entries(old.aiValues || {}).forEach(([k, v]) => { if (v.provenance === "user" || !(p.option.aiValues && p.option.aiValues[k])) { p.option.aiValues = p.option.aiValues || {}; p.option.aiValues[k] = v; } });
      p.option.id = old.id; p.option.manualScores = old.manualScores; p.option.notes = p.option.notes || old.notes;
      if (old.priceCheck) p.option.priceCheck = old.priceCheck;
      S.decision.options[i] = p.option;
      toast("Option updated with the latest page details.");
    } else {
      S.decision.options.push(p.option);
      toast(S.decision.options.length >= 2 ? "Added. Open Compare when you're ready." : "Added. Add another option to compare.");
    }
    const added = p.option;
    S.pending = null;
    await save(); render();
    if (S.settings.autoPriceCheck && priceCheckOn(S.decision, added)) runPriceCheck(added.id);
  },
  edit(el) { S.editing = el.dataset.id; render(); },
  "cancel-edit"() { S.editing = null; render(); },
  async "save-edit"(el) {
    const o = S.decision.options.find((x) => x.id === el.dataset.id);
    readEditForm(o.id, o); S.editing = null; await save(); render();
  },
  async remove(el) { S.decision.options = S.decision.options.filter((o) => o.id !== el.dataset.id); await save(); render(); },
  async os(el) { S.decision.osPreference = el.dataset.os || null; await save(); render(); },
  async "add-crit"() {
    const inp = document.getElementById("newcrit"); const label = inp.value.trim(); if (!label) return;
    if (isAiGeneral()) {
      S.decision.criteria.push({ id: uid("c"), label: label.slice(0, 40), kind: "ai", type: "judgment", direction: "higher", weight: 3, help: "Gemini scores each option 0-10 from its page. You can override it." });
      await save(); render(); toast("Added. Reading your saved pages for it now.");
      await fillAllMissing();
      return;
    }
    S.decision.criteria.push({ id: uid("c"), label: label.slice(0, 40), kind: "manual", weight: 3 });
    await save(); render(); toast("Added. Score each option for it in the Compare tab.");
  },
  async "remove-crit"(el) { S.decision.criteria = S.decision.criteria.filter((c) => c.id !== el.dataset.id); await save(); render(); },
  async decide() { S.view = "decide"; render(); if (S.ai.enabled && (!S.decision.recommendation || S.decision.recommendation.sig !== signature(S.decision))) await requestAiExplanation(); },
  async "ai-explain"() { await requestAiExplanation(); },
  async "new-decision"() {
    S.menu = false;
    if (S.decision.options.length && !S.confirmNew) { S.confirmNew = true; render(); return; }
    S.confirmNew = false;
    const t = S.decision.title;
    await closeDecision(null);
    toast(`“${t}” is saved in Past decisions. Describe your new decision.`);
  },
  async "new-from-pending"() {
    const raw = S.pending.raw, old = S.decision;
    old.closedAt = new Date().toISOString();
    S.archive = [old, ...S.archive].slice(0, 30);
    S.decision = null; S.pending = null;
    await save();
    await handleCaptureResult({ status: "ok", raw });
    render();
    toast(`Started a new decision. “${old.title}” is saved in Past decisions.`);
  },
  async "fill-all"() { await fillAllMissing(); },
  async choose(el) { await closeDecision(el.dataset.id); },
  async "close-decision"() { if (confirmInline("close")) await closeDecision(null); },
  export() { S.menu = false; exportDecision(); render(); },
  "toggle-key"(el) { const k = document.getElementById("k"); k.type = k.type === "password" ? "text" : "password"; el.textContent = k.type === "password" ? "Show" : "Hide"; },
  async "save-settings"() {
    S.settings.geminiApiKey = document.getElementById("k").value.trim();
    S.settings.geminiModel = document.getElementById("m").value.trim();
    await chrome.storage.local.set({ settings: S.settings });
    S.ai = await getAiConfig();
    S.testResult = null;
    S.settingsMsg = S.ai.enabled ? "Saved. Use Test connection to check the key." : "Saved. AI is off until a key is added.";
    render();
    if (S.ai.enabled) upgradeManualCriteria();
  },
  async "test-ai"() {
    await actions["save-settings"]();
    S.busy.test = true; render();
    try { const r = await testConnection(); S.testResult = { ok: !!r.ok, msg: r.message }; S.settingsMsg = ""; }
    catch (e) { S.testResult = { ok: false, msg: e.message }; S.settingsMsg = ""; }
    S.ai = await getAiConfig();
    S.busy.test = false; render();
    if (S.ai.enabled && !lastAiFailure()) upgradeManualCriteria();
  },
  async wipe() {
    if (!confirmInline("wipe")) return;
    S.decision = null; S.archive = []; S.pending = null;
    await chrome.storage.local.remove(["activeDecision", "archive", "pendingCapture"]);
    S.screen = "main"; render(); toast("All decisions deleted.");
  },
  async reopen(el) {
    const d = S.archive.find((x) => x.id === el.dataset.id);
    if (S.decision) S.archive = [{ ...S.decision, closedAt: new Date().toISOString() }, ...S.archive];
    S.archive = S.archive.filter((x) => x.id !== d.id);
    delete d.closedAt; S.decision = d; S.screen = "main"; S.view = "options";
    await save(); render();
  }
};

// Two-click confirmation without browser dialogs: first click arms, second confirms.
const armed = {};
function confirmInline(key) {
  if (armed[key] && Date.now() - armed[key] < 4000) { delete armed[key]; return true; }
  armed[key] = Date.now();
  toast(key === "wipe" ? "Click again to delete all decisions." : "Click again to close this decision. It stays in Past decisions.");
  return false;
}

app.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) { if (S.menu && !e.target.closest(".menu")) { S.menu = false; render(); } return; }
  const fn = actions[el.dataset.act];
  if (fn) {
    try { await fn(el); } catch (err) { console.error(err); toast("Something went wrong: " + err.message); }
  }
});

boot();
