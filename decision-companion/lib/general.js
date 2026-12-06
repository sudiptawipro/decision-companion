// "Any decision" mode, powered by Gemini.
// Gemini proposes criteria for the person's decision and reads values for them from page text,
// quoting the page. The extension checks each quote against the page and still does all scoring.

export const AI_TYPES = ["number", "boolean", "judgment"];

// Compact copy of a captured page, kept with the option so AI can re-read it later
// (for example after the person adds a new criterion).
export function compactPage(raw) {
  const parts = [
    `Title: ${raw.name ? raw.name.text : raw.docTitle}`,
    `URL: ${raw.url}`,
    raw.price ? `Price shown: ${raw.price.text}` : "",
    (raw.specs || []).length ? "Details:\n" + raw.specs.slice(0, 80).map((s) => `${s.key}: ${s.value}`).join("\n") : "",
    (raw.bullets || []).length ? "Highlights:\n" + raw.bullets.join("\n") : "",
    "Page text:\n" + (raw.text || "")
  ];
  // Smaller input means a faster answer; 8,000 characters covers the useful part of most product pages.
  return parts.filter(Boolean).join("\n").slice(0, 8000);
}

const norm = (s) => String(s || "").toLowerCase().replace(/[\s ]+/g, " ").replace(/[“”"'’‘]/g, "").trim();

export function quoteFound(quote, pageText) {
  if (!quote) return false;
  const q = norm(quote);
  if (q.length < 4) return false;
  return norm(pageText).includes(q);
}

export function promptCriteria(decision, qa, sampleNames = []) {
  return `You help someone set up a decision so options can be compared fairly. Propose the criteria to compare options on.

Decision: ${decision.title}
What they said: """${(decision.description || "").slice(0, 1500)}"""
${qa.length ? "Their answers:\n" + qa.map((x) => `- ${x.q}: ${x.a || "(skipped)"}`).join("\n") : ""}
${sampleNames.length ? "Options they have looked at so far: " + sampleNames.join("; ") : ""}

Rules:
- 4 to 7 criteria that matter for THIS person and this kind of choice. Do not include price; it is handled separately.
- type "number" when web pages for such options usually state a measurable value (e.g. "Commute time" in minutes, "Battery capacity" in mAh, "Annual fees" in rupees). Give "unit" and "direction": "higher" or "lower" is better.
- type "boolean" for yes/no features (e.g. "Has a dishwasher"). "direction": "higher" means yes is good, "lower" means no is good.
- type "judgment" for qualities that need reading and judging (e.g. "Build quality", "Course reputation"). These are scored 0-10.
- "weight" 1-5 reflecting how much this person seems to care.
- "help": one short sentence telling the person what is measured and what scores well.
- "priceRelevant": true if the options have a price the person pays (products, services, rentals, courses), else false.

Return JSON only:
{"priceRelevant": boolean, "criteria": [{"label": string (max 4 words), "type": "number"|"boolean"|"judgment", "unit": string|null, "direction": "higher"|"lower", "weight": 1-5, "help": string}]}`;
}

export function promptExtractGeneral(decision, criteria, pageText) {
  const list = criteria.map((c) => `- id "${c.id}": ${c.label} (${c.type}${c.unit ? ", unit " + c.unit : ""}${c.type === "boolean" ? ", yes/no" : ""}${c.help ? "; " + c.help : ""})`).join("\n");
  return `You read a web page for someone comparing options for a decision. Fill in each criterion ONLY from what the page says.

Decision: ${decision.title}
What matters to them: """${(decision.description || "").slice(0, 600)}"""

Criteria:
${list}

Page:
"""
${pageText}
"""

Rules:
- "quote": copy a short exact phrase from the page (max 200 characters) that supports the value. Copy it character for character.
- If the page does not state it, use null for value and quote. Never guess or use outside knowledge.
- number: value is a plain number in the given unit. If no unit is given, also return "unit" as the page writes it (for example "L", "kg", "W").
- boolean: value is true or false.
- judgment: value is a few words describing what the page shows, "score" is 0-10 for how well this option does on the criterion for this person, and "reason" is one short sentence. If the page gives no basis, use null for score.

Also judge the page itself:
- "pageKind": "single option" if the page is about one thing they could choose, "list of options" for search results or category pages, "cart or checkout", or "unrelated" if it is not an option at all.
- "fitsDecision": false only if this option clearly does not belong in this decision (for example a hotel page in a decision about schools, or an accessory when they are choosing the main product); otherwise true.
- "fitNote": if fitsDecision is false, one short sentence saying why, addressed to the person; otherwise null.

Return JSON only:
{"pageKind": string, "fitsDecision": boolean, "fitNote": string|null, "name": short name of the option on this page (max 8 words), "price_inr": number|null, "values": {"<criterion id>": {"value": ..., "unit": string|null, "score": number|null, "quote": string|null, "reason": string|null}}}`;
}

export function displayAiValue(crit, v) {
  if (v == null || v === "") return "";
  if (crit.type === "boolean") return v === true || /^(yes|true)$/i.test(String(v)) ? "Yes" : "No";
  if (crit.type === "number") {
    const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
    if (isNaN(n)) return String(v);
    if (/^(inr|rs|₹|rupees?)$/i.test(crit.unit || "")) return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
    return `${n.toLocaleString("en-IN")}${crit.unit ? " " + crit.unit : ""}`;
  }
  return String(v).slice(0, 80);
}

// Apply a Gemini extraction result to an option. Only fills what is missing unless overwrite.
export function applyExtraction(option, criteria, result, pageText, { overwrite = false } = {}) {
  option.aiValues = option.aiValues || {};
  let filled = 0;
  const vals = (result && result.values) || {};
  criteria.forEach((c) => {
    const r = vals[c.id];
    const cur = option.aiValues[c.id];
    if (cur && cur.provenance === "user") return;
    if (cur && !overwrite) return;
    if (!r || (r.value == null && r.score == null)) return;
    let value = r.value;
    if (c.type === "number") { const n = typeof value === "number" ? value : parseFloat(String(value).replace(/,/g, "")); value = isNaN(n) ? null : n; }
    if (c.type === "boolean") value = value === true || /^(yes|true)$/i.test(String(value));
    const score = c.type === "judgment" && r.score != null && !isNaN(+r.score) ? Math.max(0, Math.min(10, +r.score)) : null;
    if (value == null && score == null) return;
    const found = quoteFound(r.quote, pageText);
    // A number criterion with no unit ("Capacity" across appliances): learn it from the reply or the quote, once.
    if (c.type === "number" && !c.unit && value != null) {
      const fromQuote = r.quote && (String(r.quote).match(new RegExp(String(value).replace(".", "\\.") + "\\s*(L|litres?|ltrs?|kg|W|watts?|ton|tons|mAh|inch|inches|cm|mm|GB|TB|hrs?|hours?|years?|stars?)\\b", "i")) || [])[1];
      const u = (typeof r.unit === "string" && r.unit.trim().length <= 8 && r.unit.trim()) || fromQuote;
      if (u) c.unit = /^l(itres?|trs?)?$/i.test(u) ? "L" : u;
    }
    option.aiValues[c.id] = {
      value, score, display: displayAiValue(c, value), provenance: "ai",
      quote: r.quote || null, quoteFound: found, reason: r.reason || null,
      source: r.quote ? (found ? `Gemini, quoting the page: "${r.quote}"` : `Gemini says the page states "${r.quote}", but that exact text wasn't found on the page. Check it.`) : "Gemini, without a quote from the page. Check it."
    };
    filled++;
  });
  return filled;
}
