// Flight price check: the same flight (flight number, date, route) on other travel sites.
// Same result shape as pricecheck.js (option.priceCheck), with kind "flight". Fares are the listed fare for the
// searched passengers, as each site shows it in its results.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AIRLINE = "6E|AI|UK|SG|QP|IX|I5|9I|S5|G8|2T|EK|QR|EY|SQ|TG|LH|BA|AF|KL|FZ|WY|UL|MH|AK|FD|VJ|TR|GF|SV|KU|CX|NH|JL|VS|TK";
const FN = new RegExp(`(?<![A-Z0-9])(${AIRLINE})[ -]?(\\d{2,4})\\b`, "g");
const IATA = new Set(("DEL BOM BLR MAA CCU HYD GOI GOX AMD PNQ COK TRV CCJ IXE JAI LKO VNS PAT GAU IXB BBI RPR NAG IDR BHO IXC SXR " +
  "IXJ ATQ UDR JDH IXZ IXR VTZ TRZ IXM CJB STV BDQ DED HDO DXN NMI DXB AUH SHJ DOH MCT BAH KWI RUH JED SIN BKK HKT KUL CMB " +
  "MLE KTM DAC LHR FRA CDG AMS IST JFK EWR SFO YYZ SYD MEL HKG NRT").split(" "));
const DOMESTIC = new Set(("DEL BOM BLR MAA CCU HYD GOI GOX AMD PNQ COK TRV CCJ IXE JAI LKO VNS PAT GAU IXB BBI RPR NAG IDR BHO IXC SXR " +
  "IXJ ATQ UDR JDH IXZ IXR VTZ TRZ IXM CJB STV BDQ DED HDO DXN NMI").split(" "));
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, "0");

export const FLIGHT_SITES = [
  { id: "mmt", name: "MakeMyTrip", host: /(^|\.)makemytrip\.com$/i,
    search: (f) => `https://www.makemytrip.com/flight/search?itinerary=${f.from}-${f.to}-${dmy(f.date, "/")}&tripType=O&paxType=A-${f.adults}_C-0_I-0&intl=${f.intl}&cabinClass=E` },
  { id: "cleartrip", name: "Cleartrip", host: /(^|\.)cleartrip\.com$/i,
    search: (f) => `https://www.cleartrip.com/flights/results?adults=${f.adults}&childs=0&infants=0&class=Economy&depart_date=${dmy(f.date, "/")}&from=${f.from}&to=${f.to}&intl=${f.intl === "true" ? "y" : "n"}` },
  { id: "skyscanner", name: "Skyscanner", host: /(^|\.)skyscanner\.(co\.in|net|com)$/i,
    search: (f) => `https://www.skyscanner.co.in/transport/flights/${f.from.toLowerCase()}/${f.to.toLowerCase()}/${f.date.slice(2).replace(/-/g, "")}/?adultsv2=${f.adults}&cabinclass=economy&rtn=0` },
  { id: "wego", name: "Wego", host: /(^|\.)wego\.(co\.in|com)$/i,
    search: (f) => `https://www.wego.co.in/flights/searches/c${f.from}-c${f.to}-${f.date}/economy/${f.adults}a:0c:0i?sort=price&order=asc` }
];
export const flightSiteOf = (host) => FLIGHT_SITES.find((s) => s.host.test(String(host || "").replace(/^www\./, ""))) || null;
function dmy(iso, sep) { const [y, m, d] = iso.split("-"); return `${d}${sep}${m}${sep}${y}`; }

function dateFrom(s) {
  s = String(s || "");
  let m;
  if ((m = s.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/\b(\d\d)\/(\d\d)\/(20\d\d)\b/))) return `${m[3]}-${m[2]}-${m[1]}`;
  if ((m = s.match(/\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,']*(20\d\d|\d\d)\b/i))) {
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${y}-${pad(MON[m[2].toLowerCase()])}-${pad(+m[1])}`;
  }
  return "";
}

// The flight on a page: flight numbers, route, date and departure time. Null for a page listing many flights.
export function parseFlight(url, text) {
  text = String(text || "");
  let from = "", to = "", date = "", adults = 0;
  let u = null;
  try { u = new URL(url); } catch (e) { /* not a URL */ }
  if (u) {
    const P = (k) => u.searchParams.get(k) || "";
    const it = P("itinerary").match(/^([A-Z]{3})-([A-Z]{3})-(\d\d\/\d\d\/\d{4})/);
    if (it) { from = it[1]; to = it[2]; date = dateFrom(it[3]); }
    if (!from && /^[A-Z]{3}$/i.test(P("from")) && /^[A-Z]{3}$/i.test(P("to"))) { from = P("from").toUpperCase(); to = P("to").toUpperCase(); date = dateFrom(P("depart_date") || P("date")); }
    const sk = u.pathname.match(/\/flights\/([a-z]{3})\/([a-z]{3})\/(\d{6})/i);
    if (!from && sk) { from = sk[1].toUpperCase(); to = sk[2].toUpperCase(); date = `20${sk[3].slice(0, 2)}-${sk[3].slice(2, 4)}-${sk[3].slice(4)}`; }
    const wg = u.pathname.match(/\/searches\/[ac]?([A-Z]{3})-[ac]?([A-Z]{3})-(20\d\d-\d\d-\d\d)/i);
    if (!from && wg) { from = wg[1].toUpperCase(); to = wg[2].toUpperCase(); date = wg[3]; }
    const pax = P("paxType").match(/A-(\d)/) || P("adultsv2").match(/(\d)/) || P("adults").match(/(\d)/);
    if (pax) adults = +pax[1];
  }
  if (!from) {
    const codes = [...text.matchAll(/\b([A-Z]{3})\b/g)].map((m) => m[1]).filter((c) => IATA.has(c));
    if (codes.length >= 2) { from = codes[0]; to = codes.find((c) => c !== from) || ""; }
  }
  if (!date) date = dateFrom(text);
  const numbers = [...new Set([...text.matchAll(FN)].map((m) => `${m[1].toUpperCase()}-${m[2]}`))];
  if (!numbers.length || numbers.length > 3 || !from || !to || !date) return null;
  const dep = (text.match(/\b([01]\d|2[0-3]):[0-5]\d\b/) || [])[0] || "";
  const intl = String(!(DOMESTIC.has(from) && DOMESTIC.has(to)));
  return { numbers, from, to, date, dep, adults: adults || 1, intl };
}

export const flightOf = (option) => option && (option.flight || null);
export function flightApplies(option) { return !!(option && option.attrs && option.attrs.price && flightOf(option)); }

// Runs inside a results tab. Scrolls to load more, then reads each flight card: flight numbers, times, fare.
// Returns { blocked } when the site shows a human check instead of results.
export async function readFlightCards(airlineRe) {
  const body = () => document.body ? document.body.innerText : "";
  if (/just a moment|verify you are (a )?human|are you a robot|captcha|performing security verification|press (&|and) hold/i.test(document.title + " " + body().slice(0, 3000)) || /captcha/i.test(location.pathname)) return { blocked: true, cards: [] };
  for (let i = 0; i < 4; i++) { window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 700)); }
  window.scrollTo(0, 0);
  const FNr = new RegExp(`(?<![A-Z0-9])(${airlineRe})[ -]?(\\d{2,4})\\b`, "g"), FN1 = new RegExp(`(?<![A-Z0-9])(${airlineRe})[ -]?\\d{2,4}\\b`);
  const seen = new Set(), cards = [];
  const els = [...document.querySelectorAll("body *")].filter((e) => e.children.length <= 2 && e.textContent.length < 60 && FN1.test(e.textContent));
  for (const el of els) {
    let c = el;
    for (let i = 0; i < 10 && c.parentElement; i++) {
      c = c.parentElement;
      const t = c.innerText || "";
      const fns = [...new Set([...t.matchAll(FNr)].map((m) => `${m[1].toUpperCase()}-${m[2]}`))];
      if (fns.length > 3) break;
      const prices = (t.match(/(?:₹|Rs\.?|INR)\s?[\d,]{3,}/g) || []).map((p) => parseInt(p.replace(/[^\d]/g, ""), 10)).filter((v) => v >= 500);
      const times = t.match(/\b([01]\d|2[0-3]):[0-5]\d\b/g) || [];
      if (prices.length && times.length >= 2) {
        const key = fns.join("+") + times[0];
        if (!seen.has(key)) { seen.add(key); cards.push({ numbers: fns, dep: times[0], arr: times[1], price: prices[0], text: t.replace(/\s+/g, " ").slice(0, 200) }); }
        break;
      }
    }
  }
  return { blocked: false, cards: cards.slice(0, 60) };
}

async function inTab(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    const until = Date.now() + 25000;
    while (Date.now() < until) {
      const t = await chrome.tabs.get(tab.id).catch(() => null);
      if (!t) throw new Error("The tab was closed");
      if (t.status === "complete") break;
      await sleep(300);
    }
    let last = { blocked: false, cards: [] };
    for (let i = 0; i < 6; i++) {
      await sleep(i ? 1500 : 800);
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readFlightCards, args: [AIRLINE] });
      last = (r && r.result) || last;
      if (last.cards.length) break;
      if (last.blocked && i >= 3) break; // give a passing check a few seconds, never solve one
    }
    return last;
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

// Same flight = same flight numbers (all legs), and the same departure time when both sides show one.
export function flightMatch(f, card) {
  const same = f.numbers.length === card.numbers.length && f.numbers.every((n) => card.numbers.includes(n));
  if (!same) return { level: "none" };
  if (f.dep && card.dep && f.dep !== card.dep) return { level: "maybe", reason: `Departs ${card.dep}, your page says ${f.dep}` };
  return { level: "same", reason: "" };
}

export async function checkFlightSites(option, onUpdate = () => {}) {
  const f = flightOf(option);
  const home = flightSiteOf(option.host);
  const targets = FLIGHT_SITES.filter((s) => s !== home);
  const entries = {};
  await Promise.all(targets.map(async (s) => {
    onUpdate(s.id, { status: "checking", name: s.name });
    const searchUrl = s.search(f);
    let entry;
    try {
      const r = await inTab(searchUrl);
      if (r.blocked) entry = { status: "failed", error: `${s.name} asked for a human check, which the extension doesn't answer` };
      else if (!r.cards.length) entry = { status: "failed", error: "No results could be read" };
      else {
        const hits = r.cards.map((c) => ({ ...c, ...flightMatch(f, c) })).filter((c) => c.level !== "none").sort((a, b) => (a.level === "same" ? 0 : 1) - (b.level === "same" ? 0 : 1) || a.price - b.price);
        const best = hits[0];
        const cheapest = r.cards.reduce((m, c) => (!m || c.price < m.price ? c : m), null);
        entry = best ? { status: "ok", offer: { title: `${best.numbers.join(" + ")}, ${best.dep} to ${best.arr}`, url: searchUrl, price: best.price, match: best.level, reason: best.reason } }
          : { status: "none", note: `Not in the first ${r.cards.length} flights${cheapest ? `; cheapest there ₹${cheapest.price.toLocaleString("en-IN")} (${cheapest.numbers.join(" + ")})` : ""}` };
      }
    } catch (e) { entry = { status: "failed", error: e.message || String(e) }; }
    entries[s.id] = { name: s.name, searchUrl, error: "", offer: null, ...entry };
    onUpdate(s.id, entries[s.id]);
  }));
  return { kind: "flight", flight: f, query: `${f.numbers.join(" + ")} ${f.from}-${f.to} ${f.date}`, checkedAt: new Date().toISOString(), stores: entries };
}
