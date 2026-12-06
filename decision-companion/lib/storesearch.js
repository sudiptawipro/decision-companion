// Reads a store's search results page. Self-contained so it can run inside a store tab via
// chrome.scripting.executeScript({ func: extractSearchResults, args: [pattern] }), or on a
// fetched page parsed with DOMParser (pass the parsed document and its real URL).
export function extractSearchResults(productHrefPattern, docArg, baseArg) {
  const doc = docArg || document;
  const re = new RegExp(productHrefPattern, "i");
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const rupee = /₹\s?([\d,]{3,})(?:\.\d{1,2})?/;
  const rs = /\bRs\.?\s?([\d,]{3,})(?:\.\d{1,2})?/i;
  const base = baseArg || location.href;
  const seen = new Map();
  const anchors = Array.from(doc.querySelectorAll("a[href]")).slice(0, 3000);
  for (const a of anchors) {
    let href;
    try { href = new URL(a.getAttribute("href"), base).href; } catch (e) { continue; }
    if (!re.test(href)) continue;
    const key = href.split("?")[0].split("#")[0];
    // Climb to the result card: the nearest ancestor that also holds a price.
    let card = a, price = null;
    for (let i = 0; i < 8 && card; i++) {
      // Collapse whitespace first: some stores pad their cards with thousands of spaces.
      const t = (card.textContent || "").replace(/\s+/g, " ");
      if (t.length > 3000) break;
      // Amazon: the selling price sits in .a-price (not .a-text-price, which is the struck-out MRP).
      const amz = card.querySelector && card.querySelector(".a-price:not(.a-text-price) .a-offscreen");
      // The first rupee-sign amount is the selling price; "Rs 4999" lines are usually warranty add-ons.
      const m = amz ? (amz.textContent || "").match(rupee) : (t.match(rupee) || t.match(rs));
      if (m) { price = parseInt(m[1].replace(/,/g, ""), 10); break; }
      card = card.parentElement;
    }
    if (!price || price < 50) continue;
    const img = card && card.querySelector && card.querySelector("img[alt]");
    const head = card && card.querySelector && card.querySelector("h2, h3, [class*='title'], [class*='name']");
    const titles = [a.getAttribute("title"), img && img.getAttribute("alt"), head && head.textContent, a.textContent]
      .map((x) => clean(x).replace(/^add to compare/i, "").replace(/^\d+\.\s*/, "").replace(/\s*Get \d+ Yr .*$/i, "").trim())
      .filter((x) => x && x.length > 8 && x.length <= 240 && !/₹|\bRs\.?\s?\d/i.test(x));
    const title = titles.sort((x, y) => y.length - x.length)[0];
    if (!title) continue;
    const prev = seen.get(key);
    if (!prev || title.length > prev.title.length) seen.set(key, { url: key, title, price });
    if (seen.size >= 20) break;
  }
  return Array.from(seen.values());
}
