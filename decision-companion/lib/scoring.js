// Deterministic, explainable scoring. The LLM never decides the ranking: it only writes
// words around the numbers computed here.

export const NEUTRAL = 5;
export const WEIGHT_LABELS = ["Ignore", "Minor", "Somewhat", "Important", "Very important", "Must-have level"];

// Laptop criteria. Each maps an option to a 0-10 score plus the value it was based on.
export const LAPTOP_CRITERIA = [
  { id: "price", label: "Price", attr: "price", help: "Cheaper scores higher, relative to the other options." },
  { id: "performance", label: "Performance", attr: "cpu", help: "Estimated from processor class and RAM. This is an inference, not a benchmark." },
  { id: "memory", label: "RAM", attr: "ram", help: "8 GB is basic, 16 GB comfortable, 32 GB+ for heavy work." },
  { id: "storage", label: "Storage", attr: "storage", help: "256 GB is tight, 512 GB typical, 1 TB+ roomy." },
  { id: "portability", label: "Portability", attr: "weight", help: "Lighter scores higher: about 1 kg is best, 2.5 kg+ is heavy." },
  { id: "battery", label: "Battery life", attr: "battery", help: "Uses the maker's claimed hours, which are usually optimistic." },
  { id: "graphics", label: "Graphics", attr: "gpu", help: "Dedicated graphics (RTX, RX) scores high; integrated scores low." },
  { id: "display", label: "Screen size", attr: "display", help: "Bigger scores higher. Set to Ignore if you do not care." },
  { id: "rating", label: "Store rating", attr: "rating", help: "Average customer rating on the store page." }
];

export const BASE_LAPTOP_WEIGHTS = { price: 3, performance: 3, memory: 2, storage: 2, portability: 2, battery: 2, graphics: 1, display: 0, rating: 2 };

export const USES = [
  { id: "office", label: "Office and browsing", adj: { price: 1, battery: 1 } },
  { id: "student", label: "College / studies", adj: { price: 1, portability: 1, battery: 1 } },
  { id: "programming", label: "Programming", adj: { performance: 1, memory: 2 } },
  { id: "creative", label: "Photo or video editing", adj: { performance: 2, memory: 1, graphics: 1, storage: 1, display: 1 } },
  { id: "gaming", label: "Gaming", adj: { graphics: 3, performance: 2 } },
  { id: "travel", label: "Travel a lot", adj: { portability: 2, battery: 2 } }
];

export const MUST_HAVES = [
  { id: "battery", label: "Long battery", set: { battery: 5 } },
  { id: "light", label: "Light weight", set: { portability: 5 } },
  { id: "bigscreen", label: "Big screen", set: { display: 4 } },
  { id: "gpu", label: "Dedicated graphics", set: { graphics: 5 } },
  { id: "windows", label: "Windows", os: "windows" },
  { id: "mac", label: "macOS", os: "mac" }
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function laptopCriteriaFrom(uses = [], mustHaves = []) {
  const w = { ...BASE_LAPTOP_WEIGHTS };
  uses.forEach((u) => { const def = USES.find((x) => x.id === u); if (def) Object.entries(def.adj).forEach(([k, d]) => { w[k] = (w[k] || 0) + d; }); });
  mustHaves.forEach((m) => { const def = MUST_HAVES.find((x) => x.id === m); if (def && def.set) Object.entries(def.set).forEach(([k, v]) => { w[k] = Math.max(w[k] || 0, v); }); });
  return LAPTOP_CRITERIA.map((c) => ({ id: c.id, label: c.label, kind: "auto", weight: clamp(w[c.id] || 0, 0, 5) }));
}

export function generalCriteriaFrom(labels = []) {
  const base = [
    { id: "price", label: "Price", kind: "auto", weight: 3 },
    { id: "rating", label: "Store rating", kind: "auto", weight: 2 }
  ];
  labels.filter(Boolean).slice(0, 6).forEach((l, i) => {
    if (/^(price|cost|budget)$/i.test(l.trim())) return;
    base.push({ id: "c_" + i + "_" + Math.random().toString(36).slice(2, 6), label: l.trim().slice(0, 40), kind: "manual", weight: 3 });
  });
  return base;
}

// Processor class, 0-10. Deliberately coarse; shown as "inferred".
export function cpuScore(cpu) {
  if (!cpu) return null;
  const c = cpu.toLowerCase();
  if (/m\d\s*(max|ultra)/.test(c)) return 10;
  if (/m\d\s*pro/.test(c)) return 9.5;
  const am = c.match(/\bm(\d)\b/);
  if (/apple|chip|\bm\d\b/.test(c) && am) return clamp(7 + (+am[1] - 1) * 0.6, 7, 9.5);
  if (/(i9|ultra\s*9|ryzen\s*(ai\s*)?9|core\s*9)/.test(c)) return 9.5;
  if (/(i7|ultra\s*7|ryzen\s*(ai\s*)?7|core\s*7|snapdragon\s*x\s*elite)/.test(c)) return 8;
  if (/(i5|ultra\s*5|ryzen\s*(ai\s*)?5|core\s*5|snapdragon\s*x\s*plus|snapdragon\s*x)/.test(c)) return 6.5;
  if (/(i3|ryzen\s*3|core\s*3)/.test(c)) return 4.5;
  if (/(celeron|pentium|athlon|mediatek|\bn\d{3}\b|n100|n200)/.test(c)) return 2.5;
  return null;
}

function ramScore(gb) {
  if (gb == null) return null;
  if (gb >= 64) return 10; if (gb >= 32) return 9; if (gb >= 24) return 8; if (gb >= 16) return 7; if (gb >= 12) return 5.5; if (gb >= 8) return 4; return 2;
}
function storageScore(gb) {
  if (gb == null) return null;
  if (gb >= 2048) return 10; if (gb >= 1000) return 9; if (gb >= 512) return 7; if (gb >= 256) return 4; return 2;
}
function gpuScore(gpu) {
  if (!gpu) return null;
  const g = gpu.toLowerCase();
  const rtx = g.match(/rtx\s*(\d)0(\d)0/);
  if (rtx) return clamp(6 + (+rtx[2]) * 0.7, 6, 10);
  if (/gtx|rx\s*\d{4}|radeon\s*rx|dedicated|arc\s*a\d/.test(g)) return 6;
  if (/arc|iris|radeon|apple/.test(g)) return 3.5;
  return 2;
}

// Returns { score 0-10, basis string, provenance } or null when data is missing.
function autoScore(critId, option, all) {
  const a = option.attrs || {};
  const pv = (k) => (a[k] ? a[k].provenance : null);
  switch (critId) {
    case "price": {
      if (!a.price) return null;
      const prices = all.map((o) => o.attrs && o.attrs.price && o.attrs.price.value).filter((v) => v != null);
      const min = Math.min(...prices), max = Math.max(...prices);
      const s = max === min ? 8 : 2 + 8 * (max - a.price.value) / (max - min);
      return { score: s, basis: a.price.display, provenance: pv("price") };
    }
    case "performance": {
      const cs = a.cpu ? cpuScore(a.cpu.value) : null;
      const rs = a.ram ? ramScore(a.ram.value) : null;
      if (cs == null && rs == null) return null;
      const s = cs != null && rs != null ? cs * 0.75 + rs * 0.25 : (cs != null ? cs : rs);
      const basis = [a.cpu && a.cpu.display, a.ram && a.ram.display].filter(Boolean).join(", ");
      return { score: s, basis, provenance: "inferred" };
    }
    case "memory": return a.ram ? { score: ramScore(a.ram.value), basis: a.ram.display, provenance: pv("ram") } : null;
    case "storage": return a.storage ? { score: storageScore(a.storage.value), basis: a.storage.display, provenance: pv("storage") } : null;
    case "portability": return a.weight ? { score: clamp(10 - (a.weight.value - 1.0) * (10 / 1.5), 0, 10), basis: a.weight.display, provenance: pv("weight") } : null;
    case "battery": return a.battery ? { score: clamp(a.battery.value / 14 * 10, 0, 10), basis: a.battery.display, provenance: pv("battery") } : null;
    case "graphics": { const s = a.gpu ? gpuScore(a.gpu.value) : null; return s == null ? null : { score: s, basis: a.gpu.display, provenance: pv("gpu") }; }
    case "display": return a.display ? { score: clamp((a.display.value - 11.5) / (16.5 - 11.5) * 10, 0, 10), basis: a.display.display, provenance: pv("display") } : null;
    case "rating": return a.rating ? { score: clamp((a.rating.value - 3) / 2 * 10, 0, 10), basis: a.rating.display, provenance: pv("rating") } : null;
    default: return null;
  }
}

function aiNum(x) {
  if (!x || x.value == null) return NaN;
  return typeof x.value === "number" ? x.value : parseFloat(String(x.value).replace(/,/g, ""));
}

// Criteria proposed by Gemini for general decisions. Values come from option.aiValues.
function aiCriterionScore(crit, option, all) {
  const ov = option.manualScores && option.manualScores[crit.id];
  if (ov != null && ov !== "") return { score: clamp(+ov, 0, 10), basis: `You rated ${ov}/10`, provenance: "user", source: "Your score" };
  const v = option.aiValues && option.aiValues[crit.id];
  if (!v) return null;
  const p = v.provenance || "ai";
  const src = v.source || "";
  if (crit.type === "judgment") {
    if (v.score == null) return null;
    return { score: clamp(+v.score, 0, 10), basis: `${v.display ? v.display + " · " : ""}${Math.round(+v.score)}/10`, provenance: p, source: [v.reason, src].filter(Boolean).join(" — ") };
  }
  if (crit.type === "boolean") {
    if (v.value == null) return null;
    const yes = v.value === true || /^(yes|true)$/i.test(String(v.value));
    const good = crit.direction === "lower" ? !yes : yes;
    return { score: good ? 10 : 2, basis: yes ? "Yes" : "No", provenance: p, source: src };
  }
  const num = aiNum(v);
  if (isNaN(num)) return null;
  const nums = all.map((o) => aiNum(o.aiValues && o.aiValues[crit.id])).filter((n) => !isNaN(n));
  const min = Math.min(...nums), max = Math.max(...nums);
  const s = max === min ? 8 : crit.direction === "lower" ? 2 + 8 * (max - num) / (max - min) : 2 + 8 * (num - min) / (max - min);
  return { score: s, basis: v.display || String(num), provenance: p, source: src };
}

export function criterionScore(crit, option, all) {
  if (crit.kind === "ai") return aiCriterionScore(crit, option, all);
  if (crit.kind === "manual") {
    const v = option.manualScores && option.manualScores[crit.id];
    return v == null || v === "" ? null : { score: clamp(+v, 0, 10), basis: `You rated ${v}/10`, provenance: "user" };
  }
  return autoScore(crit.id, option, all);
}

export function constraintIssues(decision, option) {
  const issues = [];
  const a = option.attrs || {};
  if (decision.budgetMax && a.price && a.price.value > decision.budgetMax) {
    issues.push(`Over budget by ${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(a.price.value - decision.budgetMax)}`);
  }
  const os = decision.osPreference;
  if (os && a.os) {
    const v = String(a.os.value).toLowerCase();
    if (os === "windows" && !/windows/.test(v)) issues.push("Not Windows");
    if (os === "mac" && !/mac/.test(v)) issues.push("Not macOS");
  }
  return issues;
}

// Full evaluation of the decision. Pure function of the stored decision.
export function evaluate(decision) {
  const options = decision.options || [];
  const crits = (decision.criteria || []).filter((c) => c.weight > 0);
  const totalWeight = crits.reduce((s, c) => s + c.weight, 0);
  const rows = options.map((o) => {
    const per = {};
    let sum = 0, covered = 0;
    const missing = [];
    crits.forEach((c) => {
      const r = criterionScore(c, o, options);
      per[c.id] = r;
      // Missing data counts as a neutral 5/10, so an option can't win just because a page left something out.
      if (r) { sum += r.score * c.weight; covered += c.weight; } else { sum += NEUTRAL * c.weight; missing.push(c.label); }
    });
    const total = covered ? sum / totalWeight : null;
    const coverage = totalWeight ? covered / totalWeight : 0;
    return { option: o, per, total, coverage, missing, issues: constraintIssues(decision, o) };
  });
  const ranked = rows.slice().sort((a, b) => {
    const ai = a.issues.length ? 1 : 0, bi = b.issues.length ? 1 : 0;
    if (ai !== bi) return ai - bi;
    return (b.total ?? -1) - (a.total ?? -1);
  });
  return { crits, rows, ranked, totalWeight };
}

// Best option per criterion (for highlighting in the comparison table).
export function bestPerCriterion(evaluation) {
  const best = {};
  evaluation.crits.forEach((c) => {
    let top = null;
    evaluation.rows.forEach((r) => { const s = r.per[c.id]; if (s && (top == null || s.score > top.score + 1e-9)) top = { id: r.option.id, score: s.score }; });
    const tie = top && evaluation.rows.filter((r) => r.per[c.id] && Math.abs(r.per[c.id].score - top.score) < 1e-9).length > 1;
    if (top && !tie) best[c.id] = top.id;
  });
  return best;
}

// Template explanation used when Gemini is unavailable, and as facts handed to Gemini.
export function explain(decision, evaluation) {
  const { ranked, crits } = evaluation;
  if (ranked.length < 2 || ranked[0].total == null) return null;
  const top = ranked[0], second = ranked[1];
  const diffs = crits.map((c) => {
    const a = top.per[c.id], b = second.per[c.id];
    if (!a || !b) return null;
    return { crit: c, delta: (a.score - b.score) * c.weight, a, b };
  }).filter(Boolean);
  const wins = diffs.filter((d) => d.delta > 0.01).sort((x, y) => y.delta - x.delta).slice(0, 3);
  const losses = diffs.filter((d) => d.delta < -0.01).sort((x, y) => x.delta - y.delta).slice(0, 2);
  const margin = (top.total ?? 0) - (second.total ?? 0);
  const closeCall = margin < 0.5;

  // What would change the outcome: raise the runner-up's strongest criterion to 5.
  // Checks every criterion, starting with the ones where the runner-up is strongest.
  let flip = null;
  const order = [...losses.map((l) => l.crit), ...decision.criteria.filter((c) => !losses.some((l) => l.crit.id === c.id))];
  for (const c of order) {
    if (c.weight >= 5) continue;
    const alt = { ...decision, criteria: decision.criteria.map((x) => (x.id === c.id ? { ...x, weight: 5 } : x)) };
    const ev2 = evaluate(alt);
    if (ev2.ranked[0] && ev2.ranked[0].option.id !== top.option.id) { flip = { crit: c, winner: ev2.ranked[0].option }; break; }
  }
  return { top, second, wins, losses, margin, closeCall, flip };
}
