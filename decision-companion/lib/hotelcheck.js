// Hotel price check: finds the same hotel, for the same dates and guests, on other travel sites.
// Same result shape as pricecheck.js (option.priceCheck), with kind "hotel". Offer prices are converted to
// the basis your own page uses (a night, or the whole stay), always before taxes and fees, so the
// "Lowest" tag and "Use this price" compare like with like.

const fmt = (v) => "₹" + Math.round(v).toLocaleString("en-IN");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const HOTEL_SITES = [
  { id: "booking", name: "Booking.com", host: /(^|\.)booking\.com$/i, basis: "stay", searchable: true },
  { id: "agoda", name: "Agoda", host: /(^|\.)agoda\.com$/i, basis: "night", searchable: true },
  // MakeMyTrip and Goibibo: their search ignores the hotel name and needs their own city and hotel ids,
  // so they can't be searched from here. A page from them still works as the starting point.
  { id: "mmt", name: "MakeMyTrip", host: /(^|\.)makemytrip\.com$/i, basis: "night", searchable: false },
  { id: "goibibo", name: "Goibibo", host: /(^|\.)goibibo\.com$/i, basis: "night", searchable: false }
];
export const hotelSiteOf = (host) => HOTEL_SITES.find((s) => s.host.test(String(host || "").replace(/^www\./, ""))) || null;
export const HOTEL_TARGETS = HOTEL_SITES.filter((s) => s.searchable);

// MakeMyTrip city codes for the cities people most often book; others fall back to the page.
const MMT_CITY = { CTDEL: "Delhi", CTBOM: "Mumbai", CTBLR: "Bengaluru", CTMAA: "Chennai", CTCCU: "Kolkata", CTHYD: "Hyderabad",
  CTGOI: "Goa", CTJAI: "Jaipur", CTUDR: "Udaipur", CTPNQ: "Pune", CTCOK: "Kochi", CTAGR: "Agra", CTXSR: "Shimla", CTXMN: "Manali",
  CTRISH: "Rishikesh", CTOOTY: "Ooty", CTMUN: "Munnar", CTXPD: "Pondicherry", CTDXB: "Dubai", CTBKK: "Bangkok", CTSIN: "Singapore" };

function isoFrom(s) {
  s = String(s || "").trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^((?:19|20)\d{2})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{2})(\d{2})(\d{4})$/))) return `${m[3]}-${m[1]}-${m[2]}`; // MakeMyTrip: MMDDYYYY
  return "";
}
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nightsBetween = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);

// The stay the person is pricing: hotel, city, dates and guests, read from the page address and data.
export function stayOf(option) {
  let u;
  try { u = new URL(option.url); } catch (e) { return null; }
  const P = (...keys) => { for (const k of keys) { const v = u.searchParams.get(k); if (v) return v; } return ""; };
  let checkin = isoFrom(P("checkin", "checkIn", "check_in", "ci", "checkInDate"));
  let checkout = isoFrom(P("checkout", "checkOut", "check_out", "co", "checkOutDate"));
  const los = parseInt(P("los"), 10);
  if (checkin && !checkout && los > 0) checkout = addDays(checkin, los);
  let adults = parseInt(P("group_adults", "adults", "adult"), 10) || 0;
  let rooms = parseInt(P("no_rooms", "rooms", "room"), 10) || 0;
  const rsq = P("roomStayQualifier"); // MakeMyTrip: "2e0e" per room
  if (rsq) { const rs = rsq.match(/\d+e\d+e/g) || []; rooms = rooms || rs.length; adults = adults || rs.reduce((t, r) => t + parseInt(r, 10), 0); }
  if (!checkin || !checkout || !(nightsBetween(checkin, checkout) >= 1)) return null;
  const lg = option.lodging || {};
  const name = String(lg.name || option.fullName || option.name || "").replace(/\s*\|.*$/, "").trim();
  let city = MMT_CITY[P("city")] || "";
  if (!city) { const parts = name.split(","); if (parts.length > 1) city = parts[parts.length - 1].trim(); }
  if (!city && lg.street) { const m = lg.street.match(/,\s*\d{5,6}\s+([^,]+),/); if (m) city = m[1].trim(); }
  if (!city && lg.locality && !/\b(road|street|lane|marg|nagar)\b/i.test(lg.locality)) city = lg.locality;
  return { name, city, checkin, checkout, nights: nightsBetween(checkin, checkout), adults: adults || 2, rooms: rooms || 1 };
}

export function hotelApplies(option) {
  if (!option || !option.attrs || !option.attrs.price) return false;
  return !!((option.lodging || hotelSiteOf(option.host)) && stayOf(option));
}

// ---------- matching hotel names ----------
const GENERIC = new Set(["hotel", "hotels", "resort", "resorts", "spa", "and", "the", "by", "a", "an", "of", "in", "at", "inn",
  "suites", "suite", "amp", "luxury", "collection", "india", "beach", "stay", "stays", "rooms"]);
const words = (s, city) => {
  const c = new Set(String(city || "").toLowerCase().split(/[^a-z0-9]+/));
  return [...new Set(String(s || "").toLowerCase().replace(/&/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !GENERIC.has(w) && !c.has(w)))];
};
export function hotelMatch(stay, title) {
  const a = words(stay.name, stay.city), b = new Set(words(title, stay.city));
  if (!a.length || !b.size) return { level: "none", reason: "Different hotel", score: 0 };
  const hit = a.filter((w) => b.has(w)).length;
  const score = hit / Math.min(a.length, b.size);
  const cover = hit / a.length;
  if (score >= 0.8 && cover >= 0.6) return { level: "same", reason: "", score };
  if (score >= 0.5) return { level: "maybe", reason: "Name only partly matches", score };
  return { level: "none", reason: "Different hotel", score };
}

// ---------- reading the sites ----------
// Runs inside a Booking.com search page (as a tab) or on a parsed copy of it.
export function readBookingCards(docArg) {
  const doc = docArg || document;
  const num = (t) => { const m = String(t || "").replace(/\s/g, "").match(/[\d,]{3,}/); return m ? parseInt(m[0].replace(/,/g, ""), 10) : 0; };
  return [...doc.querySelectorAll('[data-testid="property-card"]')].slice(0, 15).map((c) => {
    const t = c.querySelector('[data-testid="title"]'), a = c.querySelector('a[data-testid="title-link"]') || c.querySelector("a[href*='/hotel/']");
    const p = c.querySelector('[data-testid="price-and-discounted-price"]'), tx = c.querySelector('[data-testid="taxes-and-charges"]');
    const ad = c.querySelector('[data-testid="address"]');
    return { title: t ? t.textContent.trim() : "", url: a ? a.href : "", total: p ? num(p.textContent) : 0, taxes: tx ? num(tx.textContent) : 0,
      address: ad ? ad.textContent.trim() : "", unavailable: /unavailable on our site|no availability|sold out/i.test(c.textContent) };
  }).filter((x) => x.title && x.url);
}

// Runs inside an Agoda search tab: the card for one hotel id, price per night before taxes.
export function readAgodaCard(hotelId) {
  const c = document.querySelector(`[data-hotelid="${hotelId}"]`) || document.querySelector('[data-selenium="hotel-item"]');
  if (!c) return null;
  const nameEl = c.querySelector('[data-selenium="hotel-name"]') || c.querySelector("h3");
  const pe = c.querySelector('[data-selenium="display-price"]');
  const price = pe ? parseInt(pe.textContent.replace(/[^\d]/g, ""), 10) || 0 : 0;
  const a = c.querySelector("a[href]");
  return { title: nameEl ? nameEl.textContent.trim() : "", price, url: a ? a.href : location.href,
    soldOut: !price && /sold out|no rooms|not available/i.test(c.textContent) };
}

function inertDoc(html) {
  const safe = html
    .replace(/<(script|style|noscript|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|iframe|object|embed|link|meta|base)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(src|srcset)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  return new DOMParser().parseFromString(safe, "text/html");
}

async function inTab(url, func, args, tries = 6) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    const until = Date.now() + 25000;
    while (Date.now() < until) {
      const t = await chrome.tabs.get(tab.id).catch(() => null);
      if (!t) throw new Error("The tab was closed");
      if (t.status === "complete") break;
      await sleep(300);
    }
    for (let i = 0; i < tries; i++) {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
      const v = r && r.result;
      if (v && (!Array.isArray(v) || v.length)) return v;
      await sleep(1500);
    }
    return null;
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

const query = (stay) => (stay.city && !stay.name.toLowerCase().includes(stay.city.toLowerCase()) ? `${stay.name} ${stay.city}` : stay.name);

async function searchBooking(stay) {
  const q = new URLSearchParams({ ss: query(stay), checkin: stay.checkin, checkout: stay.checkout, group_adults: stay.adults,
    no_rooms: stay.rooms, group_children: 0, selected_currency: "INR" });
  const url = `https://www.booking.com/searchresults.html?${q}`;
  let cards = [];
  try {
    const res = await fetch(url, { credentials: "include" });
    if (res.ok) cards = readBookingCards(inertDoc(await res.text()));
  } catch (e) { /* fall back to a tab */ }
  if (!cards.length) cards = (await inTab(url, readBookingCards, [null]).catch(() => null)) || [];
  // Booking lists the price for the whole stay; taxes are shown separately.
  return { searchUrl: url, results: cards.map((c) => ({ title: c.title, url: c.url.split("#")[0], night: c.total ? c.total / stay.nights : 0,
    taxes: c.taxes, unavailable: c.unavailable || !c.total, address: c.address })) };
}

async function searchAgoda(stay) {
  const dates = `checkIn=${stay.checkin}&checkOut=${stay.checkout}&los=${stay.nights}&rooms=${stay.rooms}&adults=${stay.adults}&children=0&currencyCode=INR`;
  const searchUrl = `https://www.agoda.com/search?${dates}`;
  const sres = await fetch(`https://www.agoda.com/api/cronos/search/GetUnifiedSuggestResult/3/1/1/0/en-us/?searchText=${encodeURIComponent(query(stay))}&origin=IN&cid=-1&pageTypeId=1&logtime=x&isHotelLandSearch=true`, { credentials: "include" });
  if (!sres.ok) throw new Error("Agoda search didn't answer");
  const j = await sres.json();
  const hotels = (j.ViewModelList || []).filter((v) => v.IsHotel && v.ObjectId && v.ResultUrl)
    .map((v) => ({ ...v, m: hotelMatch(stay, v.Name) })).sort((a, b) => b.m.score - a.m.score);
  const h = hotels[0];
  if (!h) return { searchUrl, results: [] };
  const url = `https://www.agoda.com${h.ResultUrl}&${dates}`;
  const card = await inTab(url, readAgodaCard, [String(h.ObjectId)]);
  // Agoda lists the price for one night, before taxes and fees.
  return { searchUrl: url, results: [{ title: (card && card.title) || h.Name, url, night: (card && card.price) || 0, unavailable: !card || !card.price }] };
}

const SEARCH = { booking: searchBooking, agoda: searchAgoda };

// Checks every searchable site except the one the option came from.
export async function checkHotelSites(option, onUpdate = () => {}, { aiPick = null } = {}) {
  const stay = stayOf(option);
  const home = hotelSiteOf(option.host);
  const basis = home ? home.basis : "night";
  const toBasis = (night) => Math.round(basis === "stay" ? night * stay.nights : night);
  const targets = HOTEL_TARGETS.filter((s) => s !== home);
  const entries = {};
  await Promise.all(targets.map(async (s) => {
    onUpdate(s.id, { status: "checking", name: s.name });
    let entry;
    try {
      const r = await SEARCH[s.id](stay);
      const scored = r.results.map((x) => ({ ...x, ...hotelMatch(stay, x.title) })).filter((x) => x.level !== "none").sort((a, b) => b.score - a.score);
      let best = scored.find((x) => x.level === "same") || null;
      if (!best && aiPick && r.results.length) {
        const cands = r.results.slice(0, 8);
        const pick = await aiPick(promptPickHotel(stay, cands)).catch(() => null);
        if (pick && cands[pick.index]) best = { ...cands[pick.index], level: pick.same ? "same" : "maybe", reason: pick.same ? "" : `Gemini: ${pick.reason || "closest, not confirmed"}`, ai: true };
      }
      if (!best) best = scored[0] || null;
      if (!r.results.length) entry = { status: "failed", error: "No results could be read" };
      else if (!best) entry = { status: "none" };
      else if (best.unavailable) entry = { status: "none", note: "No rooms listed for these dates" };
      else entry = { status: "ok", offer: { title: best.title, url: best.url, price: toBasis(best.night), match: best.level, reason: best.reason || "", ai: !!best.ai,
        note: `${fmt(best.night)} a night before taxes` } };
      entry.searchUrl = r.searchUrl;
    } catch (e) {
      entry = { status: "failed", error: e.message || String(e), searchUrl: s.id === "agoda" ? "https://www.agoda.com/" : "https://www.booking.com/" };
    }
    entries[s.id] = { name: s.name, error: "", offer: null, ...entry };
    onUpdate(s.id, entries[s.id]);
  }));
  return { kind: "hotel", basis, stay, query: query(stay), checkedAt: new Date().toISOString(), stores: entries };
}

export function promptPickHotel(stay, cands) {
  const lines = cands.map((c, i) => `${i}. ${c.title}${c.address ? " | " + c.address : ""}`).join("\n");
  return `A traveller is looking at this hotel: "${stay.name}"${stay.city ? ` in ${stay.city}` : ""}.

Listings found on another travel site:
${lines}

Which listing, if any, is the same property? Names differ between sites (brand prefixes, "by", city suffixes), so go by the distinctive name and location.
Reply with JSON: {"index": number or null, "same": true if you are confident it is the same property, else false, "reason": "under 10 words"}. Use null if none is even close.`;
}
