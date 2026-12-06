// Does the page the person just added make sense for their decision?
// Runs only on an explicit add and only produces warnings for the confirmation card;
// the person can always add the page anyway.
import { looksLikeLaptop, fmtINR } from "./attributes.js";

const LIST_URL = /(\/s\?|\/s\/|\/search|[?&](q|k|query|searchterm|keyword|search_query)=|hotel-listing|\/listing|\/results|\/category\/|\/categories\/|\/browse|\/c\/|\/b\/|\/collections?\/|flight\/search|\/srp|\/sr\?)/i;
const CART_URL = /\/(cart|basket|bag|checkout|viewcart|payment|payments|order-summary|review-booking)(\/|\?|$)/i;
const AUTH_URL = /\/(login|signin|sign-in|register|signup|account|my-account|ap\/signin)(\/|\?|$)/i;
const ACCESSORY = /\b(bag|backpack|sleeve|case|stand|charger|adapter|adaptor|skin|cover|keyboard|mouse|cooling pad|screen guard|screen protector|table|cable|dock|docking|hub|battery for|ram for|ssd for)\b/i;

// Rough topic detection, so an obvious mismatch (a watch in a travel decision) is caught
// without AI. Only fires when both the page and the decision clearly match a topic and the
// topics don't overlap.
export const TOPICS = [
  { id: "laptop", label: "a laptop", re: /\b(laptops?|notebook pc|macbook|chromebook|ultrabook)\b/i },
  { id: "phone", label: "a phone", re: /\b(smartphones?|mobile phones?|iphone|galaxy [asmz]\d|redmi|oneplus \d|pixel \d|5g phone)\b/i },
  { id: "watch", label: "a watch", re: /\b(smart ?watch(es)?|watch(es)?|wearables?|fitness band|smartband)\b/i },
  { id: "audio", label: "headphones or speakers", re: /\b(headphones?|earbuds?|earphones?|tws|neckband|speakers?|soundbar)\b/i },
  { id: "tv", label: "a TV", re: /\b(tv|television|smart tv|oled tv|qled)\b/i },
  { id: "camera", label: "a camera", re: /\b(camera|dslr|mirrorless)\b/i },
  { id: "appliance", label: "a home appliance", re: /\b(refrigerator|fridge|washing machine|air conditioner|split ac|inverter ac|microwave|dishwasher|air purifier|water purifier|vacuum cleaner)\b/i },
  { id: "vehicle", label: "a vehicle", re: /\b(car|suv|sedan|hatchback|scooter|motorcycle|bike|ev)\b/i },
  { id: "travel", label: "travel", re: /\b(travel|trip|holiday|vacation|destination|beach|resort|hotels?|homestay|villa stay|flights?|airline|tour package|itinerary)\b/i },
  { id: "home", label: "a home to rent or buy", re: /\b(flat|apartment|\dbhk|\d bhk|rent(al)?|pg accommodation|independent house|plot for sale)\b/i },
  { id: "education", label: "a course or college", re: /\b(college|university|course|degree|mba|b\.?tech|school admission|bootcamp|certification)\b/i },
  { id: "job", label: "a job", re: /\b(job offer|job opening|careers?|hiring|salary|ctc)\b/i },
  { id: "insurance", label: "insurance", re: /\b(insurance|policy premium|health cover|term plan)\b/i },
  { id: "furniture", label: "furniture", re: /\b(sofa|mattress|bed frame|wardrobe|office chair|dining table|recliner)\b/i }
];

export function topicsOf(text) {
  return TOPICS.filter((t) => t.re.test(text || "")).map((t) => t.id);
}

export function pageTopics(raw) {
  let path = "";
  try { path = decodeURIComponent(new URL(raw.url).pathname).replace(/[-_/]+/g, " "); } catch (e) { /* ignore */ }
  const name = (raw.name && raw.name.text) || "";
  return topicsOf([name, raw.docTitle, path].join(" | "));
}

export function decisionTopics(decision) {
  if (!decision) return [];
  if (decision.category === "laptop") return ["laptop"];
  return topicsOf([decision.title, decision.description, ...(decision.criteria || []).map((c) => c.label)].join(" | "));
}

// Returns the page's topic label when it clearly belongs to a different kind of decision.
export function topicMismatch(raw, decision) {
  const p = pageTopics(raw), d = decisionTopics(decision);
  if (!p.length || !d.length) return null;
  if (p.some((x) => d.includes(x))) return null;
  // A laptop page also matches "watch"/"travel" words sometimes; trust the strongest single topic.
  return TOPICS.find((t) => t.id === p[0]);
}

export function localFitCheck(raw, option, decision) {
  const w = [];
  let path = "/";
  try { path = new URL(raw.url).pathname + new URL(raw.url).search; } catch (e) { /* ignore */ }
  const title = (raw.name && raw.name.text) || raw.docTitle || "";

  // 1. Wrong kind of page.
  if (CART_URL.test(path) || /\b(shopping cart|your cart|checkout)\b/i.test(raw.docTitle || "")) {
    w.push({ kind: "page", text: "This looks like a cart or checkout page, not one option. Open the item's own page and add that instead." });
  } else if (AUTH_URL.test(path)) {
    w.push({ kind: "page", text: "This looks like a sign-in or account page, not an option." });
  } else if (/^\/?(\?.*)?$/.test(path)) {
    w.push({ kind: "page", text: "This is a site's home page, not one option. Open the page for a specific item." });
  } else if (LIST_URL.test(path) || ((raw.priceMentions || 0) >= 12 && !raw.structuredProduct && (raw.specs || []).length < 3)) {
    w.push({ kind: "page", text: "This looks like a list of many options (search results or a category). Open one option's own page and add that, so the details belong to a single choice." });
  }

  if (!decision) return w;

  // 2. Doesn't fit the goal.
  const mism = topicMismatch(raw, decision);
  if (mism) {
    w.push({ kind: "goal", topic: mism.id, text: `This looks like ${mism.label}, but your current decision is "${decision.title}". It probably belongs in a separate decision.` });
  } else if (decision.category === "laptop") {
    if (looksLikeLaptop(raw) && ACCESSORY.test(title) && !/\b(with|includes?)\b.*\b(bag|backpack|mouse)\b/i.test(title)) {
      w.push({ kind: "goal", text: "This looks like a laptop accessory, not a laptop." });
    } else if (!looksLikeLaptop(raw) && !w.some((x) => x.kind === "page")) {
      w.push({ kind: "goal", text: `This doesn't look like a laptop, so it may not belong in "${decision.title}".` });
    }
  }
  const price = option.attrs.price && option.attrs.price.value;
  if (decision.budgetMax && price && price > decision.budgetMax) {
    const over = price - decision.budgetMax;
    const pct = Math.round((over / decision.budgetMax) * 100);
    w.push({ kind: "budget", text: `${fmtINR(price)} is ${fmtINR(over)} (${pct}%) over your budget of ${fmtINR(decision.budgetMax)}. It will rank below options within budget.` });
  }
  return w;
}

// Turn the fit fields Gemini returns alongside the page read into warnings.
export function aiFitWarnings(result, decision) {
  const w = [];
  if (!result) return w;
  const kind = String(result.pageKind || "").toLowerCase();
  if (/list|results|many/.test(kind)) w.push({ kind: "page", text: "Gemini thinks this page lists many options rather than one. Add a single option's page instead.", ai: true });
  else if (/cart|checkout/.test(kind)) w.push({ kind: "page", text: "Gemini thinks this is a cart or checkout page.", ai: true });
  else if (/unrelated|other|not an option/.test(kind)) w.push({ kind: "page", text: "Gemini thinks this page isn't an option you could choose.", ai: true });
  if (result.fitsDecision === false) {
    w.push({ kind: "goal", topic: "ai", text: result.fitNote ? String(result.fitNote).slice(0, 220) : `Gemini thinks this doesn't fit "${decision.title}".`, ai: true });
  }
  return w;
}
