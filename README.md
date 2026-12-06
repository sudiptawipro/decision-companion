# Decision Companion

A Chrome extension (Manifest V3 side panel) that helps you choose between options you find on different
websites. You describe the decision, add the product, hotel, flight or other pages you are considering, set what
matters to you, and the panel compares them side by side and recommends one, showing where every fact came from.
The scoring is plain code; Gemini (optional) is used only for language tasks such as reading pages and writing
the recommendation. Cross-store price checks cover Amazon.in, Flipkart, Croma, Reliance Digital and Vijay Sales,
plus hotel (Booking.com, Agoda) and flight checks.

Current version: see `decision-companion/manifest.json`.

## Folder layout

| Path | What it is |
| --- | --- |
| `decision-companion/` | The extension itself (plain JavaScript, no build step). Its own README has full details. |
| `docs/` | Product and design documents exported from the project (see below). |

## Load it in Chrome (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `decision-companion` folder (the one with `manifest.json`).
4. Pin the extension and click its toolbar button to open the side panel.

After changing any file, click the reload arrow on the extension's card and reopen the side panel.

## Where to put your Gemini API key

The extension works without a key (comparison and scoring run locally). With a key, Gemini reads criteria from
pages, suggests what to compare and writes the recommendation. Get a key at https://aistudio.google.com.

- **Recommended:** open the side panel, then **Settings**, paste the key, **Save**, then **Test connection**.
  The key stays in that Chrome profile only.
- **Or a local file:** copy `decision-companion/config.local.example.js` to `decision-companion/config.local.js`
  and paste the key there. `config.local.js` is listed in `.gitignore`, so it is never committed.

Never put a real key in `config.js`: that file is committed and must keep the placeholder
`PASTE_YOUR_GEMINI_API_KEY_HERE`. Before pushing you can check with:

```bash
git grep -nE 'AIza[0-9A-Za-z_-]{20,}|GEMINI_API_KEY: "[^P]' -- decision-companion
```

## Testing

Run the manual test plan before each release: [`docs/test-plan.pdf`](docs/test-plan.pdf)
(live version: https://claude.ai/artifact/HSGhgpw8WoJQnPUrZJodj1).

## Documents

| File | What it is | Live version |
| --- | --- | --- |
| [`docs/assessment-and-build-plan.pdf`](docs/assessment-and-build-plan.pdf) | PRD assessment, MVP, architecture sketch and phased plan | https://claude.ai/artifact/VzcxWSbZ3grnEqYWyUJkJn |
| [`docs/test-plan.pdf`](docs/test-plan.pdf) | Manual test plan | https://claude.ai/artifact/HSGhgpw8WoJQnPUrZJodj1 |
| [`docs/side-panel-design-canvas.pdf`](docs/side-panel-design-canvas.pdf) | Side panel redesign (light and dark), toolbar icon, price check proposal | https://claude.ai/artifact/R9GvPFwY77ZKgGKUQXLeiZ |
| [`docs/price-check-design.html`](docs/price-check-design.html) (and `.pdf`) | Cross-store price check design | https://claude.ai/artifact/Kj8jC873fxNkv3hyr2QHUW |
| `docs/design-canvas-source/` | Source files of the design canvas boards, for reference | |

The PDFs are snapshots from 6 Dec 2026; the live links may have changed since.

## Known limits

- The Gemini key is called directly from the browser; a backend key proxy is not built yet.
- Store page and search-result parsing was tested on live pages for some stores and on simulated pages for others;
  layouts change, so expect occasional misses.
