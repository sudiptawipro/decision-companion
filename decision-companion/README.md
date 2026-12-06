# Decision Companion (v0.3.0)

A Chrome side panel that helps you pick between options you find on different websites.

- **Laptops (tuned):** Amazon.in, Flipkart, Croma and Dell pages are read without AI, using known page layouts.
- **Any other decision (with a Gemini key):** a flat to rent, a phone, a college, a holiday, a job offer.
  Gemini suggests what to compare from your description and answers, reads those values from each page
  you add (quoting the page), and the extension does the scoring.
- **Any other decision (without a key):** price and rating are read from the page; you list what matters
  and score each option yourself from 0 to 10.

## Load it in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `decision-companion` folder (the one containing `manifest.json`).
4. Pin the extension, then click its toolbar button to open the side panel.

After you change any file, click the reload arrow on the extension's card in `chrome://extensions`
and close and reopen the side panel.

## Which sites work

- **Any website** can be added: a hotel on MakeMyTrip, a flat on NoBroker, a phone on any store, a college page.
  The first time you click **Add the page I'm on** on a site other than the four stores below, the panel asks
  you to allow reading pages you add (Chrome shows its own prompt once). The extension only reads a page when
  you click Add. If you'd rather not allow it, right-click the page and choose **Add this page to my decision**,
  or press **Alt+Shift+D**; that works on any site, one page at a time, with no extra permission.
- **Tuned for laptops:** Amazon.in, Flipkart, Croma and Dell product pages are read with store-specific rules.
- **Everywhere else** the extension reads the page title, the main price shown near the top (tagged Inferred),
  and any structured product data. With a Gemini key, it also reads your criteria from the page text.
- **Can't be read:** Chrome's own pages (chrome://, the Web Store), PDFs opened in Chrome, and content inside
  embedded frames. On travel sites, add the details page for one hotel or flight rather than the search results list,
  and let the page finish loading first.

## Add your Gemini API key (optional)

The extension works without a key. With one, Gemini is used for three language tasks only:
understanding your description, filling gaps when a product page is hard to read, and writing the
recommendation in plain words. The ranking itself is always computed by the extension from your priorities.

Either:

- **In the app (recommended):** side panel, then **Settings**, paste the key, **Save**, then **Test connection**.
  The key stays in this browser profile only.
- **In a local file:** copy `config.local.example.js` to `config.local.js`, replace
  `PASTE_YOUR_GEMINI_API_KEY_HERE` with your key, then reload the extension. `config.local.js` is git-ignored.
  Leave `config.js` with its placeholder, because that file is committed.

Get a key at https://aistudio.google.com. The model defaults to `gemini-flash-latest`; you can type another model id in Settings.

## How to use it

1. **Describe the decision** ("laptop for college under 70k, mostly coding"). You get at most three
   quick follow-up questions, all optional. Or skip this and click **Add the page I'm on first**.
2. **Add options while browsing.** On a product page, click **Add the page I'm on**. A small card shows
   what was read; click **Add**, **Edit details**, or **Discard**. If the page was hard to read, the card
   opens in edit mode. On sites other than the four stores, right-click the page and choose
   **Add this page to my decision**, or press **Alt+Shift+D**.
3. **Compare** any time. Each value is tagged with where it came from:
   **Page** (read from the store page), **Inferred** (worked out by the extension, e.g. from the title),
   **AI** (filled in by Gemini), **You** (typed by you).
4. **Priorities**: set how much each thing matters (Ignore to Must-have level), budget and OS.
5. **Help me decide** ranks the options with a weighted score, explains why the top option wins,
   what you give up, and which priority would change the result. Options over budget go to the bottom.
6. **I chose ...** or **More > Close this decision** saves it to Past decisions. Only one decision is active at a time.

## Any-decision mode (needs a Gemini key)

1. Describe the decision. Gemini asks up to 3 questions about your situation (for a flat: "Do you have a car?").
2. From your answers it proposes 4 to 7 criteria, each one of:
   - **number** with a direction, e.g. "Distance to office, km, lower is better" (scored relative to the other options),
   - **yes/no**, e.g. "Has parking" (yes 10, no 2),
   - **judgment**, e.g. "Society amenities", which Gemini scores 0-10 from the page with a one-line reason.
   You can change weights, remove criteria, or add your own (Gemini then reads saved pages for it).
3. Each page you add is read by Gemini for those criteria. Every value has a quote from the page; the extension
   checks that the quote really appears on the page and tells you when it doesn't. Hover a value to see the quote.
4. You can correct any value with **Edit** on the Options tab; your values are tagged You and are never overwritten.
5. Missing values count as an average 5/10 for everyone, so an option can't win just because its page left something out.

## Prices on other stores (v0.3.0)

For product decisions (laptops, phones, watches, audio, TVs, cameras, appliances, furniture), each option card has
"Check other stores". It searches Amazon.in, Flipkart, Croma, Reliance Digital and Vijay Sales (skipping the store the
option came from) and shows
the best match from each as an offer under that option. It runs only when you click, unless you turn on
"Check other stores automatically when I add a product" in Settings (off by default).

- Matching is local, with no AI: the brand and every model number in the name must appear in the listing, and RAM,
  storage and variant words (Pro, Plus, Max...) must agree. Those are marked "Same model". Near matches are marked
  "Maybe" with the reason (for example "8 GB RAM") and can be added as a separate option.
- Offers never change scores by themselves. "Use this price" on a same-model offer sets the option's price, with a
  "Store search" badge and the store name; "Use this price" on your page's row puts it back.
- Compare shows the store under the price. The Decide verdict adds where the winner is cheapest, and says when a
  cheaper listing of another option would change the winner.
- Flipkart, Reliance Digital and Amazon.in are read with a direct request; Croma and Vijay Sales (and any store that
  blocks the direct request) are opened in a background tab that closes itself.
- Flipkart search results for appliances often leave out the model number, so those show as "Maybe: Listing doesn't
  show the model number" and never set the price by themselves.
- Not added: Tata CLiQ (its search sends to an error page), JioMart (search page says it can't be found) and brand
  stores such as Samsung (search results show no prices). Checked live in December 2026.
- A store that can't be read gets an "Open the search there" link,
  never a guessed price. Results are kept with the option; after 6 hours they are marked as possibly out of date.
- Checked live on Flipkart, Croma, Reliance Digital and Vijay Sales search pages (December 2026). Amazon.in could not be checked live from here,
  so its parsing is tested on sample pages only.

## Matching the same product, and hotels (v0.4.0)

Products are matched on the model code first. The extension reads the model number from the page (Amazon's
"Item model number", Flipkart's "Model Name", spec tables), searches each store for brand plus model code, and
treats a listing containing the same code as the same product however the store words its name. Only when that
finds nothing certain does it search by name. Store wording is folded together ("OTG" and "Oven Toaster Grill",
TV and television). When nothing matches exactly, the closest listing of the same brand and size is shown as a
Maybe with the reason; Maybes never count toward "Lowest". With a Gemini key on, Gemini picks between listings
when the model code can't settle it, and the row says "per Gemini".

Hotels: on a hotel page with dates in its address (Booking.com, Agoda, MakeMyTrip, Goibibo, or any page with
schema.org Hotel data), "Check other travel sites" looks for the same hotel, dates and guests on Booking.com
(read directly) and Agoda (its name search, then a background tab). Prices are compared before taxes and fees,
in the basis your page uses: a night (MakeMyTrip, Agoda) or the whole stay (Booking.com).
Not searched: MakeMyTrip and Goibibo (their search ignores the hotel name and needs their own hotel ids) and
hotels' own sites (each is different). A page from any of them still works as the starting point.

Flights: add a page for one flight (a booking or review page that names the flight number, route and date, on any
site). "Check other travel sites" looks for the same flight number and departure time on MakeMyTrip, Cleartrip,
Skyscanner and Wego, in background tabs. MakeMyTrip and Cleartrip read fine. Skyscanner and Wego show a bot check
(a captcha or a Cloudflare page) before any results; the extension never answers those, so their row links to the
search instead. Airline sites (IndiGo and others) have no search address to open, and ixigo hides flight numbers
in its results, so neither is searched. A results list with many flights is not treated as one flight.

## What works and what is stubbed

Works now:
- Side panel, one active decision, past decisions, export to JSON, delete all data.
- Setup from a description with local parsing of budget, uses and must-haves (no AI needed).
- Capture from Amazon.in, Flipkart, Croma and Dell product pages, plus any other site via right-click or shortcut.
  Reads structured product data, spec tables, price, rating and title.
- Confirmation card with confidence, inline editing, duplicate detection (re-capturing a page updates it but keeps your edits).
- Comparison table with per-row best value, missing data shown as missing, and source tags.
- Deterministic weighted scoring, budget/OS constraints, "close call" detection, what-would-change-it check.
- Gemini integration for setup, gap filling, and the plain-language explanation, with fallbacks when it fails.

Limits and stubs:
- Any-decision mode is weaker than the laptop path: values come from Gemini rather than fixed rules, judgment
  scores are Gemini's opinion of the page (tagged AI, you can override them), criteria differ each time you
  set up a similar decision, and pages that load content after scrolling or behind tabs may be read incompletely.
  Each page added costs one Gemini call; adding a criterion re-reads every saved page.
- Store page layouts change often. The selectors were written against known layouts and tested on
  simulated pages, not live store pages; expect some fields to come back empty until tuned on real pages.
- Performance is a coarse estimate from processor class and RAM, not benchmarks. It is always tagged Inferred.
- No price history or price-drop alerts, and no reviews analysis. Bank card, coupon and exchange offers are not included in store prices.
- The key is called directly from the browser. The plan's backend proxy (to keep the key off the device) is not built.
- Data is kept in `chrome.storage.local`, not IndexedDB yet.

## Files

- `manifest.json` - Chrome extension manifest (MV3).
- `config.js` - Gemini key placeholder and model (committed; keep the placeholder).
- `config.local.js` - your private key, git-ignored (copy it from `config.local.example.js`).
- `background.js` - opens the panel, right-click menu and keyboard shortcut capture.
- `sidepanel.html|css|js` - the whole interface.
- `lib/extract.js` - reads a product page (runs inside the page, read-only).
- `lib/attributes.js` - turns page data into laptop attributes with source tags.
- `lib/scoring.js` - criteria, weights, scoring and explanation.
- `lib/setup.js` - local understanding of the description and follow-up questions.
- `lib/gemini.js` - Gemini calls and prompts.
- `lib/general.js` - any-decision mode: criteria and page-reading prompts, quote checking.
- `lib/pricecheck.js` and `lib/storesearch.js` - prices on other stores: store search, reading results, same-model matching.
