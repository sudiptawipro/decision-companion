// Cross-store price check: finds the same product on other Indian stores and reads their listed prices.
// Runs only when the person asks (or when they turned on auto-check in Settings). Matching is local and
// deterministic; nothing here changes scores until the person picks a price with "Use this price".
import { extractSearchResults } from "./storesearch.js";

export const STORES = [
  { id: "amazon", name: "Amazon.in", host: /(^|\.)amazon\.in$/i,
    search: (q) => `https://www.amazon.in/s?k=${encodeURIComponent(q)}`,
    pattern: "amazon\\.in/(?:[^/?#]+/)?(?:dp|gp/product)/[A-Z0-9]{10}", mode: "fetch",
    canonical: (u) => { const m = u.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i); return m ? `https://www.amazon.in/dp/${m[1]}` : u; } },
  { id: "flipkart", name: "Flipkart", host: /(^|\.)flipkart\.com$/i,
    search: (q) => `https://www.flipkart.com/search?q=${encodeURIComponent(q)}`,
    pattern: "flipkart\\.com/.+/p/itm", mode: "fetch" },
  { id: "croma", name: "Croma", host: /(^|\.)croma\.com$/i,
    search: (q) => `https://www.croma.com/searchB?q=${encodeURIComponent(q)}%3Arelevance&text=${encodeURIComponent(q)}`,
    pattern: "croma\\.com/.+/p/\\d+", mode: "tab" },
  { id: "reliance", name: "Reliance Digital", host: /(^|\.)reliancedigital\.in$/i,
    search: (q) => `https://www.reliancedigital.in/products?q=${encodeURIComponent(q)}`,
    pattern: "reliancedigital\\.in/product/", mode: "fetch" },
  { id: "vijay", name: "Vijay Sales", host: /(^|\.)vijaysales\.com$/i,
    search: (q) => `https://www.vijaysales.com/search-listing?q=${encodeURIComponent(q)}`,
    pattern: "vijaysales\\.com/p/", mode: "tab" }
];

export const SHOPPING_TOPICS = ["laptop", "phone", "watch", "audio", "tv", "camera", "appliance", "furniture"];
export const CACHE_MS = 6 * 3600 * 1000;

export function storeOfHost(host) { return STORES.find((s) => s.host.test(String(host || "").replace(/^www\./, ""))) || null; }

// Price check makes sense for product decisions with a priced option, not for trips, jobs or courses.
export function priceCheckApplies(decision, topicIds, option) {
  if (!option || !option.attrs || !option.attrs.price) return false;
  if (decision && decision.category === "laptop") return true;
  if (storeOfHost(option.host)) return true;
  return (topicIds || []).some((t) => SHOPPING_TOPICS.includes(t));
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const UNIT = /^\d+(\.\d+)?(gb|tb|mb|cm|mm|inch|in|hz|ghz|w|wh|mah|mp|kg|g|th|nd|rd|st|gen|hrs?|hours?|yrs?|years?|l|litre|ltr|ton|star|k)$/;
const SPECISH = /^(i[3579]|m[1-5]|ddr\d|lpddr\d+x?|wifi\d|usb\d|win\d+|ssd\d*|hd|fhd|uhd|4k|5g|4g|ax\d+)$/;
const VARIANT = ["pro", "max", "plus", "ultra", "mini", "lite", "air", "fe", "neo", "prime", "flip", "fold"];
// Words that look like variants but are feature names here ("Air Fry", "Air Purifier").
const variantsIn = (n) => { const w = n.split(" "); return VARIANT.filter((v) => w.some((x, i) => x === v && !(v === "air" && /^(fry|fryer|purifier|conditioner|cooler)$/.test(w[i + 1] || "")))); };
// Sizes that must agree when both sides state them: litres, inches, millimetres (watch cases).
function measures(text) {
  const out = {};
  for (const m of String(text || "").toLowerCase().matchAll(/(\d+(?:\.\d+)?)[\s-]*(l|ltr|ltrs|litre|litres|liter|liters|inch|inches|mm)\b/g)) {
    const u = /^(l|lt)/.test(m[2]) ? "L" : m[2].startsWith("inch") ? "in" : "mm";
    (out[u] = out[u] || new Set()).add(parseFloat(m[1]));
  }
  return out;
}
function measureClash(a, b) {
  const ma = measures(a), mb = measures(b);
  for (const u of Object.keys(ma)) if (mb[u] && ![...ma[u]].some((v) => mb[u].has(v))) return `${[...mb[u]][0]} ${u === "L" ? "L" : u}`;
  return "";
}
const ACCESSORY = /\b(case|cover|skin|sleeve|bag|backpack|charger|adapter|screen guard|protector|tempered|stand|cable|decal|sticker|strap only|refurbished|renewed)\b/;
const STOP = new Set(["with", "and", "the", "for", "laptop", "notebook", "thin", "light", "inch", "home", "windows", "black", "grey", "gray", "silver", "blue", "white", "green", "gold", "edition", "new", "latest", "intel", "amd", "core", "processor", "ssd", "ram", "display", "office", "smart", "series"]);

export function modelTokens(text) {
  // "MS2043DB.DB1QILN" is model + regional suffix: keep the model part only.
  const words = norm(String(text || "").replace(/\b([A-Za-z0-9]*\d[A-Za-z0-9]{3,})\.[A-Za-z0-9]+\b/g, "$1")).split(" ").filter(Boolean);
  const out = [];
  for (const w of words) {
    const hasD = /\d/.test(w), hasL = /[a-z]/.test(w);
    if (UNIT.test(w) || SPECISH.test(w)) continue;
    if (hasD && hasL && w.length >= 3) out.push(w);
    else if (!hasL && w.length >= 4 && w.length <= 6 && !/^(19|20)\d\d$/.test(w)) out.push(w);
  }
  return [...new Set(out)];
}

function sizes(text) {
  const ram = new Set(), storage = new Set();
  for (const m of String(text || "").matchAll(/(\d+(?:\.\d+)?)\s*(gb|tb)\b/gi)) {
    const gb = parseFloat(m[1]) * (/tb/i.test(m[2]) ? 1024 : 1);
    if (gb <= 64) ram.add(gb); else if (gb >= 64) storage.add(gb);
  }
  return { ram, storage };
}

// Stores word the same product differently ("OTG" vs "Oven Toaster Grill"): fold to one form before comparing.
const SYNONYMS = [[/\boven toaster (and )?griller?\b/g, "otg"], [/\btelevision\b/g, "tv"], [/\brefrigerator\b/g, "fridge"],
  [/\bair conditioner\b/g, "ac"], [/\bwashing machine\b/g, "washer"], [/\bmicrowave oven\b/g, "microwave"]];
const canon = (s) => SYNONYMS.reduce((t, [re, to]) => t.replace(re, to), norm(s));
// The model code as one run of letters and digits ("FOTG 30L RCR" -> "fotg30lrcr"), when it is specific enough to trust.
function compactModel(model) {
  const c = norm(model).replace(/ /g, "");
  return c.length >= 5 && c.length <= 24 && /\d/.test(c) && /[a-z]/.test(c) ? c : "";
}
// The product's name before the keyword list Amazon titles trail ("Faber 30L OTG with Rotisserie | Bake, Grill...").
const headOf = (text) => String(text || "").split(/\s[|]\s|\s-\s|\(|,|\bwith\b/i)[0];
const brandOf = (o) => norm(o.fullName || o.name || "").split(" ")[0] || "";

const sigWords = (text) => canon(text).split(" ").filter((w) => w.length >= 3 && /^[a-z]+$/.test(w) && !STOP.has(w));

const sourceText = (o) => [o.fullName || o.name || "", o.model || ""].join(" ");

// Short searches work best: brand + model code first, then the product name.
export function buildQueries(option) {
  const out = [];
  const brand = (String(option.fullName || option.name || "").trim().split(/\s+/)[0]) || "";
  if (option.model && compactModel(option.model)) {
    const m = String(option.model).trim();
    out.push(norm(m).startsWith(norm(brand)) ? m : `${brand} ${m}`);
  }
  const nameQ = buildQuery(option);
  if (!out.some((q) => norm(q) === norm(nameQ))) out.push(nameQ);
  return out;
}

export function buildQuery(option) {
  const src = sourceText(option);
  const head = src.split(/\s[|]\s|\s-\s|\(|,/)[0];
  const words = head.replace(/[^\w.+\- ]+/g, " ").split(/\s+/).filter((w, i) => w && (i === 0 || !STOP.has(w.toLowerCase()))).slice(0, 6);
  const have = norm(words.join(" "));
  for (const t of modelTokens(src)) { if (words.length >= 9) break; if (!have.includes(t)) words.push(t); }
  return words.join(" ");
}

// Returns { level: "same" | "maybe" | "none", reason }.
export function matchResult(option, r) {
  const src = sourceText(option);
  let slug = "";
  try { slug = decodeURIComponent(new URL(r.url).pathname).replace(/[-_/]+/g, " "); } catch (e) {}
  const target = canon(r.title + " " + slug), compact = norm(r.title + " " + slug).replace(/ /g, "");
  const srcN = norm(src);
  const brand = brandOf(option);
  // "hard" rejections are never offered, not even as the closest listing.
  if (!brand || !target.split(" ").includes(brand)) return { level: "none", reason: "Different brand", hard: true };
  if (ACCESSORY.test(norm(r.title)) && !ACCESSORY.test(srcN)) return { level: "none", reason: "Accessory or refurbished", hard: true };
  const p = option.attrs && option.attrs.price && option.attrs.price.value;
  if (p && (r.price < p * 0.4 || r.price > p * 2.5)) return { level: "none", reason: "Price too far off", hard: true };

  let level = "none", reason = "";
  const toks = modelTokens(src);
  const clash = measureClash(src, r.title + " " + slug);
  const cm = compactModel(option.model);
  if (cm && compact.includes(cm)) level = "same";
  else if (toks.length) {
    const hit = toks.filter((t) => compact.includes(t)).length / toks.length;
    if (hit === 1) level = "same";
    else if (hit >= 0.5) { level = "maybe"; reason = "Model number differs"; }
    else if (!modelTokens(r.title).length && !clash) {
      // Some stores (Flipkart appliances) leave the model number out of search results entirely.
      const sw = sigWords(src.split(/\(|\bwith\b/i)[0]).slice(0, 8);
      const tw = new Set(target.split(" "));
      if (sw.length && sw.filter((w) => tw.has(w)).length / sw.length >= 0.7) { level = "maybe"; reason = "Listing doesn't show the model number"; }
    }
  } else {
    const tw = new Set(target.split(" "));
    const share = (ws) => ws.length ? ws.filter((w) => tw.has(w)).length / ws.length : 0;
    const sw = sigWords(src).slice(0, 8), hw = sigWords(headOf(src)).slice(0, 8);
    const hit = share(sw), headHit = share(hw);
    if (hit >= 0.85 || (hw.length >= 3 && headHit >= 0.85)) level = "same";
    else if (hit >= 0.6 || headHit >= 0.6) { level = "maybe"; reason = "Name only partly matches"; }
    // A short name ("Faber 30L OTG") that fully matches still can't tell sibling models apart.
    if (level === "same" && hw.length < 3 && hit < 0.85) { level = "maybe"; reason = "Same brand, type and size; model not confirmed"; }
    // Your page names no model number but the listing does: it may be any of several models.
    if (level === "same" && (modelTokens(r.title).length || (option.model && !cm))) { level = "maybe"; reason = "Check the model number"; }
    if (level === "maybe" && reason === "Name only partly matches" && headHit === 1) reason = "Same brand, type and size; model not confirmed";
  }
  if (level === "none") return { level, reason: reason || "Different model" };
  if (clash && level !== "same") return { level: "none", reason: `Different size (${clash})`, hard: true };
  if (clash) { level = "maybe"; reason = `Listed as ${clash}`; }

  // Variant words (Pro, Plus, Max...) must agree.
  const sv = variantsIn(srcN), tv = variantsIn(norm(r.title));
  const extra = tv.filter((v) => !sv.includes(v)), lost = sv.filter((v) => !tv.includes(v) && !variantsIn(target).includes(v));
  if (level === "same" && (extra.length || lost.length)) { level = "maybe"; reason = extra.length ? `Listed as ${extra[0][0].toUpperCase() + extra[0].slice(1)}` : `Doesn't say ${lost[0][0].toUpperCase() + lost[0].slice(1)}`; }

  // Memory and storage must agree when both sides state them.
  const rs = sizes(r.title + " " + slug);
  const oRam = option.attrs && option.attrs.ram && option.attrs.ram.value;
  const oSto = option.attrs && option.attrs.storage && option.attrs.storage.value;
  const os = sizes(src);
  const wantRam = oRam || (os.ram.size === 1 ? [...os.ram][0] : null);
  const wantSto = oSto || (os.storage.size === 1 ? [...os.storage][0] : null);
  if (level === "same" && wantRam && rs.ram.size && !rs.ram.has(wantRam)) { level = "maybe"; reason = `${[...rs.ram][0]} GB RAM`; }
  if (level === "same" && wantSto && rs.storage.size && !rs.storage.has(wantSto)) { level = "maybe"; const s = [...rs.storage][0]; reason = `${s >= 1024 ? s / 1024 + " TB" : s + " GB"} storage`; }
  return { level, reason };
}

// How alike two names are (shared words over all words), used to rank uncertain matches.
function similarity(a, b) {
  const A = new Set(sigWords(a)), B = new Set(sigWords(b));
  const inter = [...A].filter((w) => B.has(w)).length, uni = new Set([...A, ...B]).size;
  return uni ? inter / uni : 0;
}

export function pickOffer(option, results) {
  const scored = results.map((r) => ({ ...r, ...matchResult(option, r), sim: similarity(sourceText(option), r.title) })).filter((r) => r.level !== "none");
  const same = scored.filter((r) => r.level === "same").sort((a, b) => a.price - b.price);
  if (same.length) return same[0];
  // Uncertain matches: the closest name first, not the cheapest, so a different model doesn't win on price.
  const maybe = scored.filter((r) => r.level === "maybe").sort((a, b) => (b.sim - a.sim) || (a.price - b.price))[0];
  if (maybe) return maybe;
  return closest(option, results);
}

// Nothing matched: offer the most alike listing of the same brand (right size, sensible price) so the person
// can judge it, labelled as unconfirmed. It never counts towards "Lowest".
function closest(option, results) {
  const src = sourceText(option);
  const c = results.map((r) => ({ ...r, ...matchResult(option, r), sim: similarity(headOf(src) + " " + src, r.title) }))
    .filter((r) => !r.hard && r.sim >= 0.1).sort((a, b) => (b.sim - a.sim) || (a.price - b.price))[0];
  if (!c) return null;
  return { ...c, level: "maybe", reason: `Closest listing, not confirmed (${c.reason.toLowerCase()})` };
}

// ---------- reading store search pages ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function viaFetch(store, url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(url, { credentials: "include", signal: ctl.signal });
    if (!res.ok) return { blocked: true, results: [] };
    const html = await res.text();
    if (/captcha|robot check|enter the characters you see|access denied/i.test(html.slice(0, 20000))) return { blocked: true, results: [] };
    // Parse inertly: drop scripts, inline handlers and anything that loads, so nothing from the store page
    // tries to run inside the extension (Chrome logs blocked inline handlers as extension errors).
    const safe = html
      .replace(/<(script|style|noscript|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<(script|iframe|object|embed|link|meta|base)\b[^>]*>/gi, "")
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\s(src|srcset)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    const doc = new DOMParser().parseFromString(safe, "text/html");
    return { results: extractSearchResults(store.pattern, doc, res.url || url) };
  } finally { clearTimeout(t); }
}

async function viaTab(store, url) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      const t = await chrome.tabs.get(tab.id).catch(() => null);
      if (!t) throw new Error("The store tab was closed");
      if (t.status === "complete") break;
      await sleep(300);
    }
    // Client-rendered stores fill results in after load; look a few times.
    for (let i = 0; i < 5; i++) {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractSearchResults, args: [store.pattern, null, null] });
      const results = (r && r.result) || [];
      if (results.length) return { results };
      await sleep(1500);
    }
    return { results: [] };
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

export async function searchStore(store, query) {
  const url = store.search(query);
  let out = { results: [] };
  try {
    if (store.mode === "fetch") out = await viaFetch(store, url).catch(() => ({ blocked: true, results: [] }));
    if (!out.results.length) out = await viaTab(store, url);
  } catch (e) {
    return { status: "failed", searchUrl: url, error: e.message || String(e) };
  }
  const results = out.results.map((r) => ({ ...r, url: store.canonical ? store.canonical(r.url) : r.url }));
  return { status: results.length ? "ok" : "failed", searchUrl: url, results, error: results.length ? "" : "No results could be read" };
}

// Checks every store except the one the option came from. onUpdate(storeId, entry) fires as each one finishes.
// aiPick(prompt) is optional: when no listing is certainly the same model, Gemini is asked to pick one;
// it returns { index, same, reason } or null.
export async function checkOtherStores(option, onUpdate = () => {}, { aiPick = null } = {}) {
  const queries = buildQueries(option);
  const home = storeOfHost(option.host);
  const targets = STORES.filter((s) => s !== home);
  const entries = {};
  await Promise.all(targets.map(async (s) => {
    onUpdate(s.id, { status: "checking", name: s.name });
    let r = null, offer = null, pool = [];
    // Model code first; if that finds nothing certain, the product name.
    for (const q of queries) {
      const got = await searchStore(s, q);
      if (!r || got.status === "ok") r = got;
      if (got.status !== "ok") continue;
      pool.push(...got.results.filter((x) => !pool.some((y) => y.url === x.url)));
      offer = pickOffer(option, pool);
      if (offer && offer.level === "same") break;
    }
    if (aiPick && pool.length && !(offer && offer.level === "same")) {
      const cands = pool.map((x) => ({ ...x, ...matchResult(option, x) })).filter((x) => !x.hard).slice(0, 8);
      if (cands.length) {
        const pick = await aiPick(promptPickListing(option, cands)).catch(() => null);
        if (pick && cands[pick.index]) {
          const c = cands[pick.index];
          offer = { ...c, level: pick.same ? "same" : "maybe", reason: pick.same ? "Gemini: same model" : `Gemini: ${pick.reason || "closest, not confirmed"}`, ai: true };
        }
      }
    }
    const ok = pool.length > 0;
    const entry = { name: s.name, searchUrl: r.searchUrl, status: ok ? (offer ? "ok" : "none") : "failed", error: ok ? "" : (r.error || ""),
      offer: offer ? { title: offer.title, url: offer.url, price: offer.price, match: offer.level, reason: offer.reason, ai: !!offer.ai } : null };
    entries[s.id] = entry;
    onUpdate(s.id, entry);
  }));
  return { query: queries[0], queries, checkedAt: new Date().toISOString(), stores: entries };
}

// Prompt for aiPick: the person's product and numbered listings from one store.
export function promptPickListing(option, cands) {
  const lines = cands.map((c, i) => `${i}. ${c.title} | Rs ${c.price}`).join("\n");
  return `A shopper is looking at this product:
"${option.fullName || option.name}"${option.model ? `\nModel number: ${option.model}` : ""}

Listings found on another store:
${lines}

Which listing, if any, is the same product (same brand, model, size and variant; colour may differ)? Names differ between stores, so go by model code, size and specs.
Reply with JSON: {"index": number or null, "same": true if you are confident it is the same model, else false, "reason": "under 10 words"}. Use null if none is even close.`;
}

export function bestSameOffer(option) {
  const st = option.priceCheck && option.priceCheck.stores;
  if (!st) return null;
  return Object.entries(st).map(([id, e]) => (e.offer && e.offer.match === "same" ? { storeId: id, store: e.name, ...e.offer } : null))
    .filter(Boolean).sort((a, b) => a.price - b.price)[0] || null;
}
