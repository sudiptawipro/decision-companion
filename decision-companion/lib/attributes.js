import { parseFlight } from "./flightcheck.js";
// Turns raw page evidence into option attributes, each with provenance:
//   verified - read directly from the page (price element, spec table, structured data)
//   inferred - worked out by the extension from text (e.g. RAM parsed from the title)
//   ai       - filled in by Gemini from the page text
//   user     - typed in by the person
// Every attribute keeps a short source note so the person can see where it came from.

export const LAPTOP_ATTRS = [
  { id: "price", label: "Price", unit: "INR" },
  { id: "cpu", label: "Processor" },
  { id: "ram", label: "RAM", unit: "GB" },
  { id: "storage", label: "Storage", unit: "GB" },
  { id: "gpu", label: "Graphics" },
  { id: "display", label: "Screen size", unit: "in" },
  { id: "weight", label: "Weight", unit: "kg" },
  { id: "battery", label: "Battery life", unit: "hrs" },
  { id: "os", label: "Operating system" },
  { id: "rating", label: "Store rating", unit: "/5" }
];
export const GENERAL_ATTRS = [
  { id: "price", label: "Price", unit: "INR" },
  { id: "rating", label: "Store rating", unit: "/5" }
];
export const CORE_LAPTOP = ["price", "cpu", "ram", "storage", "display"];

export function attrDefs(category) {
  return category === "laptop" ? LAPTOP_ATTRS : GENERAL_ATTRS;
}

const NUM = (s) => {
  if (s == null) return null;
  const m = String(s).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
};

export function parsePrice(text) {
  if (text == null) return null;
  const t = String(text).replace(/[,\s]/g, "");
  const m = t.match(/(\d+(\.\d+)?)/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return v > 0 ? Math.round(v) : null;
}

export function looksLikeLaptop(raw) {
  const hay = [raw.name && raw.name.text, raw.docTitle, raw.url, ...(raw.specs || []).slice(0, 30).map((s) => s.key + " " + s.value)].join(" ").toLowerCase();
  return /\b(laptop|notebook|macbook|chromebook|ultrabook|thinkpad|vivobook|zenbook|ideapad|inspiron|pavilion|aspire|yoga|legion|rog|tuf gaming)\b/.test(hay);
}

function findSpec(specs, keyRe, valueRe) {
  for (const s of specs) {
    if (keyRe.test(s.key) && (!valueRe || valueRe.test(s.value))) return s;
  }
  return null;
}

function mk(value, display, provenance, source) {
  return { value, display, provenance, source };
}

export function fmtINR(n) {
  if (n == null || isNaN(n)) return "";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

export function fmtStorage(gb) {
  if (gb == null) return "";
  return gb >= 1000 ? `${+(gb / 1024).toFixed(gb % 1024 === 0 ? 0 : 1)} TB` : `${gb} GB`;
}

// Display string for any attribute value.
export function displayFor(id, value) {
  if (value == null || value === "") return "";
  switch (id) {
    case "price": return fmtINR(value);
    case "ram": return `${value} GB`;
    case "storage": return fmtStorage(value);
    case "display": return `${value}"`;
    case "weight": return `${value} kg`;
    case "battery": return `${value} hrs`;
    case "rating": return `${value} / 5`;
    default: return String(value);
  }
}

// Parse a typed or AI-provided value into the attribute's stored value.
export function parseValue(id, input) {
  if (input == null || String(input).trim() === "") return null;
  const s = String(input).trim();
  switch (id) {
    case "price": return parsePrice(s);
    case "ram": return NUM(s);
    case "storage": {
      const m = s.match(/(\d+(\.\d+)?)\s*(tb|gb)?/i);
      if (!m) return null;
      const v = parseFloat(m[1]);
      return m[3] && m[3].toLowerCase() === "tb" ? Math.round(v * 1024) : v;
    }
    case "display": {
      const m = s.match(/(\d+(\.\d+)?)\s*(cm|centimet)/i);
      if (m) return +(parseFloat(m[1]) / 2.54).toFixed(1);
      return NUM(s);
    }
    case "weight": {
      const kg_g = s.match(/(\d+(?:\.\d+)?)\s*kg\s*(\d+)\s*g\b/i);
      if (kg_g) return +(parseFloat(kg_g[1]) + parseFloat(kg_g[2]) / 1000).toFixed(2);
      const m = s.match(/(\d+(\.\d+)?)\s*(kg|kilo|g\b|gram|lb|pound)?/i);
      if (!m) return null;
      let v = parseFloat(m[1]);
      const u = (m[3] || "kg").toLowerCase();
      if (u.startsWith("g")) v = v / 1000;
      if (u.startsWith("lb") || u.startsWith("pound")) v = v * 0.4536;
      if (!m[3] && v > 50) v = v / 1000; // probably grams
      return +v.toFixed(2);
    }
    case "battery": return NUM(s);
    case "rating": { const v = NUM(s); return v != null && v <= 5 ? v : null; }
    default: return s;
  }
}

// Main entry: raw page evidence -> option object.
export function normalize(raw, category) {
  const specs = raw.specs || [];
  let title = (raw.name && raw.name.text) || raw.docTitle || "";
  // Prefer the page heading when it is the same name with more detail (often the model number).
  if (raw.heading && raw.heading.length > title.length && raw.heading.toLowerCase().startsWith(title.toLowerCase().slice(0, 12))) title = raw.heading;
  const bullets = (raw.bullets || []).join(" | ");
  const attrs = {};
  const srcSpec = (s) => `Spec table: "${s.key}"`;

  // Price
  if (raw.price) {
    const v = parsePrice(raw.price.text);
    if (v) {
      const guess = /guess/.test(raw.price.source);
      attrs.price = mk(v, fmtINR(v), guess ? "inferred" : "verified", guess ? "Largest rupee amount near the top of the page" : `From the page (${raw.price.source})`);
    }
  }
  // Hotel pages show many prices (struck-out, per stay, per room count); the room price shown as
  // "₹X + ₹Y taxes" is the one to compare, before taxes like every travel site lists it.
  if ((raw.lodging || /(^|\.)(booking|agoda|makemytrip|goibibo|cleartrip|yatra)\.com$/i.test(String(raw.host || "").replace(/^www\./, ""))) && (!attrs.price || attrs.price.provenance !== "verified" || !/structured/.test(attrs.price.source))) {
    const m = String(raw.text || "").match(/(?:₹|Rs\.?|INR)\s?([\d,]{3,})\s*\+\s*(?:₹|Rs\.?|INR)\s?[\d,]+\s*(?:taxes|tax)/i);
    const v = m && parsePrice(m[1]);
    if (v) attrs.price = mk(v, fmtINR(v), "verified", "Room price on the page, before taxes and fees");
  }
  // Flight pages list base fare, taxes and the total; the total is what you pay.
  if (parseFlight(raw.url, [raw.heading, raw.text].filter(Boolean).join("\n"))) {
    const m = String(raw.text || "").match(/(?:total (?:amount|fare|price)|grand total|you pay)[^₹\d]{0,20}(?:₹|Rs\.?|INR)\s?([\d,]{3,})/i);
    const v = m && parsePrice(m[1]);
    if (v) attrs.price = mk(v, fmtINR(v), "verified", "Total fare on the page");
  }
  // Rating
  if (raw.rating) {
    const v = NUM(raw.rating.text);
    if (v != null && v > 0 && v <= 5) {
      const rc = raw.reviewCount ? NUM(raw.reviewCount.text) : null;
      attrs.rating = mk(v, `${v} / 5`, "verified", `From the page (${raw.rating.source})${rc ? `, ${rc.toLocaleString("en-IN")} ratings` : ""}`);
    }
  }

  if (category === "laptop") {
    // RAM
    let s = findSpec(specs, /^(ram|ram (memory )?(installed )?size|memory|system memory|installed ram|ram capacity)/i, /\d+\s*gb/i);
    if (s) { const v = NUM(s.value.match(/(\d+)\s*gb/i)[1]); attrs.ram = mk(v, `${v} GB`, "verified", srcSpec(s)); }
    else {
      const m = (title + " | " + bullets).match(/(\d{1,3})\s*GB\s*(?:\/\s*)?(?:LP)?(?:DDR\d\w*|RAM|unified memory|memory)/i) || title.match(/\(\s*(\d{1,3})\s*GB\s*[/,]/i) ||
        title.match(/\b(\d{1,2})\s*GB\b(?=[^|]{0,25}?\d+\s*(?:GB|TB)\s*(?:SSD|storage|NVMe))/i);
      if (m) { const v = +m[1]; attrs.ram = mk(v, `${v} GB`, "inferred", "Read from the product title"); }
    }
    // Storage
    s = findSpec(specs, /(ssd capacity|hard (disk|drive) size|storage|ssd|hdd capacity|hard disk capacity|internal storage)/i, /\d+(\.\d+)?\s*(gb|tb)/i);
    if (s) { const v = parseValue("storage", s.value); attrs.storage = mk(v, fmtStorage(v), "verified", srcSpec(s)); }
    else {
      const m = (title + " | " + bullets).match(/(\d+(?:\.\d+)?)\s*(TB|GB)\s*(?:PCIe\s*|NVMe\s*|M\.2\s*)*(SSD|HDD|storage|eMMC)/i);
      if (m) { const v = parseValue("storage", m[1] + m[2]); attrs.storage = mk(v, fmtStorage(v), "inferred", "Read from the product title"); }
    }
    // CPU
    const cpuRe = /(Intel\s+Core\s+(?:Ultra\s+)?[3579]\s*\w*[-\s]?\w*|Intel\s+Core\s+i[3579][-\s]?\w+|Core\s+i[3579][-\s]?\w+|Core\s+Ultra\s+[3579]\s*\w*|Intel\s+(?:Celeron|Pentium|Core\s+[3579])\s*\w*|AMD\s+Ryzen\s+(?:AI\s+)?[3579]\s*\w*\s*\w*|Ryzen\s+(?:AI\s+)?[3579]\s*\w*\s*\w*|Apple\s+M\d(?:\s+(?:Pro|Max|Ultra))?|\bM\d\s+(?:Pro|Max)?\s*chip|Snapdragon\s+X\s*\w*(?:\s+\w+)?|MediaTek\s+\w+)/i;
    s = findSpec(specs, /^(processor( name| type| model)?|cpu( model)?|chipset)$/i);
    let cpuText = null;
    if (s) { const m = s.value.match(cpuRe); cpuText = m ? m[0] : s.value; }
    const brandSpec = findSpec(specs, /^processor brand$/i);
    if (cpuText && brandSpec && !new RegExp(brandSpec.value.split(" ")[0], "i").test(cpuText)) cpuText = `${brandSpec.value} ${cpuText}`;
    const tm = (title + " | " + bullets).match(cpuRe) || (/macbook/i.test(title) ? title.match(/\bM[1-9](?:\s+(?:Pro|Max|Ultra))?\b/) : null);
    const titleCpu = tm ? (/^M\d/.test(tm[0]) ? "Apple " + tm[0] : tm[0]).trim() : null;
    if (cpuText) {
      // Spec tables often say only "Core i5"; prefer the title's fuller model name when it agrees.
      const core = cpuText.replace(/^(intel|amd|apple)\s+/i, "").toLowerCase();
      if (titleCpu && titleCpu.length > cpuText.length && titleCpu.toLowerCase().includes(core)) cpuText = titleCpu;
      attrs.cpu = mk(cpuText.trim(), cpuText.trim(), "verified", srcSpec(s));
    } else if (titleCpu) attrs.cpu = mk(titleCpu, titleCpu, "inferred", "Read from the product title");
    // GPU
    s = findSpec(specs, /(graphics (coprocessor|processor|card)|gpu|graphics chipset|dedicated graphics|graphics$)/i);
    const gpuRe = /((?:NVIDIA\s+)?(?:GeForce\s+)?RTX\s*\d{4}\w*|(?:NVIDIA\s+)?GTX\s*\d{3,4}\w*|Radeon\s+RX\s*\d{4}\w*|Intel\s+Arc\s*\w*|Intel\s+(?:Iris\s+Xe|UHD)(?:\s+Graphics)?|Radeon(?:\s+Graphics)?)/i;
    if (s) attrs.gpu = mk(s.value.slice(0, 60), s.value.slice(0, 60), "verified", srcSpec(s));
    else {
      const m = (title + " | " + bullets).match(gpuRe);
      if (m) attrs.gpu = mk(m[0], m[0], "inferred", "Read from the product title");
    }
    // Display
    s = findSpec(specs, /(standing screen display size|screen size|display size|display$|screen$)/i, /\d+(\.\d+)?\s*(inch|in\b|"|”|cm|centim)/i);
    if (s) { const v = parseValue("display", s.value.match(/\d+(\.\d+)?\s*(inch|in\b|"|”|cm|centim\w*)/i)[0]); if (v > 9 && v < 21) attrs.display = mk(v, `${v}"`, "verified", srcSpec(s)); }
    if (!attrs.display) {
      const m = (title + " | " + bullets).match(/(\d{2}(?:\.\d)?)\s*(?:-|\s)?(inch|inches|in\b|"|”|cm)/i);
      if (m) { const v = parseValue("display", m[1] + " " + m[2]); if (v > 9 && v < 21) attrs.display = mk(v, `${v}"`, "inferred", "Read from the product title"); }
    }
    // Weight
    s = findSpec(specs, /(^item weight$|^weight$|net weight|product weight|^weight \(kg\))/i, /\d/);
    if (s) { const v = parseValue("weight", s.value); if (v > 0.5 && v < 6) attrs.weight = mk(v, `${v} kg`, "verified", srcSpec(s)); }
    if (!attrs.weight) {
      const m = (title + " | " + bullets).match(/(\d(?:\.\d+)?)\s*kg/i);
      if (m) { const v = +m[1]; if (v > 0.5 && v < 6) attrs.weight = mk(v, `${v} kg`, "inferred", "Read from the product title or features"); }
    }
    // Battery
    s = findSpec(specs, /(battery life|battery backup|average battery life)/i, /\d/);
    if (s) { const v = NUM(s.value); if (v > 1 && v < 40) attrs.battery = mk(v, `${v} hrs`, "verified", srcSpec(s)); }
    if (!attrs.battery) {
      const m = (title + " | " + bullets).match(/(?:up to\s*)?(\d{1,2}(?:\.\d)?)\s*(?:hrs|hours|hr)\b[^|]{0,30}battery|battery[^|]{0,40}?(\d{1,2}(?:\.\d)?)\s*(?:hrs|hours|hr)\b/i);
      if (m) { const v = +(m[1] || m[2]); if (v > 1 && v < 40) attrs.battery = mk(v, `${v} hrs`, "inferred", "Read from the feature list"); }
    }
    // OS
    s = findSpec(specs, /^(operating system|os|system software)$/i);
    if (s) attrs.os = mk(s.value.slice(0, 40), s.value.slice(0, 40), "verified", srcSpec(s));
    else {
      const m = (title + " | " + bullets).match(/(Windows\s*1[01]\s*\w*|macOS|Chrome\s*OS|DOS|Ubuntu)/i);
      if (m) attrs.os = mk(m[0], m[0], "inferred", "Read from the product title");
    }
  }

  // Name: shorten very long marketplace titles for display, keep full text.
  const fullName = title;
  const shortName = shorten(fullName);

  const option = {
    id: "opt_" + Math.random().toString(36).slice(2, 10),
    name: shortName,
    fullName,
    url: raw.url,
    host: raw.host,
    image: raw.image || null,
    capturedAt: raw.capturedAt,
    attrs,
    model: ((specs.find((x) => /^(item\s+)?model\s*(name|number|no\.?)$/i.test(String(x.key).replace(/[^\w\s.]/g, "").trim())) || {}).value) || raw.modelNumber || null,
    lodging: raw.lodging || null,
    flight: parseFlight(raw.url, [raw.heading, raw.text].filter(Boolean).join("\n")),
    manualScores: {},
    notes: ""
  };
  option.confidence = confidenceOf(option, category);
  return option;
}

export function shorten(name) {
  if (!name) return "Untitled option";
  let n = name.replace(/^(amazon\.in|amazon|flipkart(\.com)?|croma|buy)\s*:\s*/i, "").split(/\s[|]\s|\s-\s(?=Buy|Shop|Online)/i)[0];
  // Marketplace titles often put specs in parentheses or after commas.
  const paren = n.indexOf("(");
  let code = "";
  if (paren > 15) {
    // Keep a model code from the brackets ("MS2043DB" in "(MS2043DB.DB1QILN, Black)") so similar options stay tell-apart.
    const inside = n.slice(paren + 1).split(/[),]/).map((x) => x.trim());
    const c = inside.find((x) => /[A-Za-z]/.test(x) && /\d/.test(x) && x.length >= 4 && x.length <= 24 && !/^\d+(\.\d+)?\s*(gb|tb|l|cm|mm|inch|w|mah|kg|hz)\b/i.test(x) && !/\s/.test(x));
    if (c) code = c.replace(/\.[A-Za-z0-9]+$/, "").replace(/\/[A-Za-z]{1,3}$/, "");
    n = n.slice(0, paren);
  }
  if (n.length > 70) {
    const cut = n.slice(0, 70);
    n = cut.slice(0, Math.max(cut.lastIndexOf(","), cut.lastIndexOf(" "))) || cut;
  }
  n = n.replace(/[\s,\-|]+$/, "").trim();
  return code && !n.toLowerCase().includes(code.toLowerCase()) ? `${n} (${code})` : n;
}

export function confidenceOf(option, category) {
  if (category !== "laptop") return option.attrs.price ? "high" : "low";
  const found = CORE_LAPTOP.filter((k) => option.attrs[k]).length;
  return found >= 5 ? "high" : found >= 3 ? "medium" : "low";
}

export function missingCore(option, category) {
  const list = category === "laptop" ? CORE_LAPTOP : ["price"];
  return list.filter((k) => !option.attrs[k]);
}
