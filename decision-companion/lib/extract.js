// Runs inside the web page via chrome.scripting.executeScript({ func: extractPage }).
// It must be fully self-contained: no imports, no references to outer variables.
// It only reads the page; it never changes it. It returns raw evidence; interpretation
// (what is RAM, what is a price) happens in lib/attributes.js inside the extension.
export function extractPage() {
  const clean = (s) => (s == null ? "" : String(s).replace(/\s+/g, " ").trim());
  const txt = (el) => (el ? clean(el.innerText || el.textContent) : "");
  const q = (sel) => {
    try { return document.querySelector(sel); } catch (e) { return null; }
  };
  const qa = (sel) => {
    try { return Array.from(document.querySelectorAll(sel)); } catch (e) { return []; }
  };
  const firstText = (sels) => {
    for (const s of sels) {
      const t = txt(q(s));
      if (t) return { text: t, selector: s };
    }
    return null;
  };

  const host = location.hostname.replace(/^www\./, "");
  const out = {
    url: location.href.split("#")[0],
    host,
    docTitle: clean(document.title),
    capturedAt: new Date().toISOString(),
    name: null,          // { text, source }
    price: null,         // { text, source }
    rating: null,        // { text, source }
    reviewCount: null,   // { text, source }
    image: null,
    brand: null,
    specs: [],           // [{ key, value, source }]
    bullets: [],         // [string]
    text: ""
  };

  // 1. Structured data (schema.org Product in JSON-LD). Most reliable when present.
  const walk = (node, found) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, found)); return; }
    const t = node["@type"];
    const types = Array.isArray(t) ? t : [t];
    if (types.some((x) => /^(Product|ProductGroup|IndividualProduct)$/i.test(String(x)))) found.push(node);
    if (types.some((x) => /^(Hotel|LodgingBusiness|Resort|Motel|Hostel|BedAndBreakfast|VacationRental|Campground)$/i.test(String(x)))) lodgings.push(node);
    if (node["@graph"]) walk(node["@graph"], found);
  };
  const products = [], lodgings = [];
  qa('script[type="application/ld+json"]').forEach((s) => {
    try { walk(JSON.parse(s.textContent), products); } catch (e) { /* ignore bad JSON */ }
  });
  // Hotels: name and address, used to find the same hotel on other travel sites.
  const lg = lodgings[0];
  if (lg && lg.name) {
    const a = (Array.isArray(lg.address) ? lg.address[0] : lg.address) || {};
    out.lodging = { name: clean(lg.name), locality: clean(a.addressLocality || ""), region: clean(a.addressRegion || ""), street: clean(a.streetAddress || "") };
    if (!products.length) out.name = { text: out.lodging.name, source: "structured data" };
  }
  const p = products[0];
  if (p) {
    if (p.name) out.name = { text: clean(p.name), source: "structured data" };
    let offers = p.offers;
    if (Array.isArray(offers)) offers = offers[0];
    if (offers) {
      const price = offers.price ?? offers.lowPrice ?? (offers.priceSpecification && offers.priceSpecification.price);
      if (price != null && price !== "") {
        out.price = { text: String(price), currency: offers.priceCurrency || null, source: "structured data" };
      }
    }
    if (p.aggregateRating) {
      if (p.aggregateRating.ratingValue != null) out.rating = { text: String(p.aggregateRating.ratingValue), source: "structured data" };
      const rc = p.aggregateRating.reviewCount ?? p.aggregateRating.ratingCount;
      if (rc != null) out.reviewCount = { text: String(rc), source: "structured data" };
    }
    if (p.image) out.image = Array.isArray(p.image) ? (typeof p.image[0] === "string" ? p.image[0] : p.image[0] && p.image[0].url) : (typeof p.image === "string" ? p.image : p.image.url);
    if (p.brand) out.brand = clean(typeof p.brand === "string" ? p.brand : p.brand.name);
    if (Array.isArray(p.additionalProperty)) {
      p.additionalProperty.forEach((ap) => {
        if (ap && ap.name && ap.value != null) out.specs.push({ key: clean(ap.name), value: clean(ap.value), source: "structured data" });
      });
    }
  }

  // 2. Store-specific selectors. These change often; generic fallbacks follow.
  const site = {
    "amazon.in": {
      name: ["#productTitle"],
      price: ["#corePrice_feature_div .a-price-whole", ".priceToPay .a-price-whole", "#corePriceDisplay_desktop_feature_div .a-price-whole", "#priceblock_ourprice", "#priceblock_dealprice", ".a-price .a-offscreen"],
      rating: ["#acrPopover .a-icon-alt", "#averageCustomerReviews .a-icon-alt"],
      reviews: ["#acrCustomerReviewText"],
      specRows: ["#productDetails_techSpec_section_1 tr", "#productDetails_techSpec_section_2 tr", "#productDetails_detailBullets_sections1 tr", "#technicalSpecifications_section_1 tr", "#poExpander table tr", "#productOverview_feature_div table tr", ".prodDetTable tr"],
      bullets: ["#feature-bullets li"]
    },
    "flipkart.com": {
      name: ["h1 span.VU-ZEz", "h1 span.B_NuCI", "h1"],
      price: ["div.Nx9bqj.CxhGGd", "div._30jeq3._16Jk6d", "div.Nx9bqj", "div._30jeq3"],
      rating: ["div.XQDdHH", "div._3LWZlK"],
      reviews: ["span.Wphh3N", "span._2_R_DZ"],
      specRows: ["table tr"],
      bullets: ["li._7eSDEz", "li._21Ahn-"]
    },
    "croma.com": {
      name: ["h1.pd-title", "h1"],
      price: ["#pdp-product-price", ".pdp-price .amount", "span.amount"],
      rating: [".cp-rating .rating-text", ".rating-text"],
      reviews: [".cp-rating .review-text"],
      specRows: ["table tr"],
      specPairs: [["li.cp-specification-spec-info", ".cp-specification-spec-title", ".cp-specification-spec-details"]],
      bullets: [".key-features li", ".cp-keyfeature li"]
    },
    "dell.com": {
      name: ["h1.pd-title", "h1"],
      price: ["[data-testid='sharedPSPDellPrice']", ".ps-dell-price", ".sale-price", "[class*='dellPrice']"],
      rating: [".ratings-stars-label", "[class*='rating'] .sr-only"],
      reviews: [],
      specRows: ["table tr"],
      bullets: [".ps-iconography-specs li", "[class*='tech-spec'] li"]
    }
  };
  const key = Object.keys(site).find((k) => host === k || host.endsWith("." + k));
  const cfg = key ? site[key] : null;

  if (cfg) {
    if (!out.name) { const r = firstText(cfg.name); if (r) out.name = { text: r.text, source: "page heading" }; }
    const pr = firstText(cfg.price);
    if (pr && (!out.price || out.price.source !== "structured data")) out.price = { text: pr.text, source: "price on page" };
    const rt = firstText(cfg.rating);
    if (rt && !out.rating) out.rating = { text: rt.text, source: "rating on page" };
    const rv = firstText(cfg.reviews || []);
    if (rv && !out.reviewCount) out.reviewCount = { text: rv.text, source: "rating on page" };
    (cfg.bullets || []).forEach((s) => qa(s).forEach((li) => { const t = txt(li); if (t && t.length < 400) out.bullets.push(t); }));
    (cfg.specPairs || []).forEach(([row, k, v]) => qa(row).forEach((r) => {
      const kk = txt(r.querySelector(k)), vv = txt(r.querySelector(v));
      if (kk && vv) out.specs.push({ key: kk, value: vv, source: "specification table" });
    }));
  }

  // 3. Generic specification tables, definition lists and key/value rows.
  const specRowSels = (cfg && cfg.specRows) || ["table tr"];
  const seen = new Set(out.specs.map((s) => s.key.toLowerCase()));
  const pushSpec = (k, v) => {
    k = clean(k).replace(/[:‎‏]+$/g, "").replace(/^[‎‏]+/, "").trim();
    v = clean(v).replace(/^[‎‏]+/, "").trim();
    if (!k || !v || k.length > 80 || v.length > 300) return;
    const lk = k.toLowerCase();
    if (seen.has(lk)) return;
    seen.add(lk);
    out.specs.push({ key: k, value: v, source: "specification table" });
  };
  specRowSels.forEach((s) => qa(s).slice(0, 300).forEach((tr) => {
    const cells = Array.from(tr.children).filter((c) => /^(TD|TH)$/.test(c.tagName));
    if (cells.length === 2) pushSpec(txt(cells[0]), txt(cells[1]));
  }));
  qa("dl").slice(0, 20).forEach((dl) => {
    const dts = dl.querySelectorAll("dt");
    dts.forEach((dt) => { const dd = dt.nextElementSibling; if (dd && dd.tagName === "DD") pushSpec(txt(dt), txt(dd)); });
  });
  // Amazon-style "Key : Value" detail bullets.
  qa("#detailBullets_feature_div li").forEach((li) => {
    const t = txt(li); const m = t.match(/^([^:]{2,60}?)\s*:\s*(.+)$/);
    if (m) pushSpec(m[1], m[2]);
  });

  // 4. Fallbacks for name and price.
  if (!out.name) {
    const og = q('meta[property="og:title"]');
    const h1 = txt(q("h1"));
    if (h1) out.name = { text: h1, source: "page heading" };
    else if (og && og.content) out.name = { text: clean(og.content), source: "page metadata" };
    else out.name = { text: out.docTitle, source: "tab title" };
  }
  if (!out.price) {
    const meta = q('meta[property="product:price:amount"], meta[property="og:price:amount"], meta[itemprop="price"]');
    if (meta && meta.content) out.price = { text: meta.content, source: "page metadata" };
  }
  if (!out.price) {
    // Pick the most prominent rupee amount near the top of the page.
    let best = null;
    const re = /(?:₹|Rs\.?|INR)\s?[\d,]{3,}(?:\.\d{1,2})?/i;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n, count = 0;
    while ((n = walker.nextNode()) && count < 4000) {
      count++;
      const m = n.nodeValue && n.nodeValue.match(re);
      if (!m) continue;
      const el = n.parentElement;
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.top + window.scrollY > 1800) continue;
      const style = getComputedStyle(el);
      if (style.textDecorationLine && style.textDecorationLine.includes("line-through")) continue;
      const size = parseFloat(style.fontSize) || 0;
      if (!best || size > best.size) best = { text: m[0], size };
    }
    if (best) out.price = { text: best.text, source: "largest price on page (guess)" };
  }
  if (!out.image) {
    const ogi = q('meta[property="og:image"]');
    if (ogi && ogi.content) out.image = ogi.content;
  }

  // 5. Visible text sample, used only if AI extraction is requested.
  const main = q("main") || q("#dp") || q("#container") || document.body;
  out.text = clean(main ? main.innerText : "").slice(0, 9000);
  // Signals used to warn when the page is a list of many options rather than one.
  // The visible heading often carries the model number that structured data leaves out.
  out.heading = txt(q("h1")).slice(0, 300);
  const mm = (main ? main.innerText : "").replace(/[\u200e\u200f]/g, "").match(/Model\s*(?:Name|Number|No\.?)[ \t]*:?[ \t]*([A-Za-z0-9][A-Za-z0-9.\-\/]*(?:[ ][A-Za-z0-9][A-Za-z0-9.\-\/]*){0,4})/i);
  if (mm) out.modelNumber = mm[1];
  out.structuredProduct = products.length > 0;
  const allPrices = (document.body.innerText || "").match(/(?:₹|Rs\.?|INR)\s?[\d,]{3,}/gi) || [];
  out.priceMentions = new Set(allPrices.map((x) => x.replace(/\D/g, ""))).size;
  out.specs = out.specs.slice(0, 150);
  out.bullets = out.bullets.slice(0, 20);
  return out;
}
