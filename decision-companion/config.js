// Decision Companion configuration.
//
// GEMINI API KEY PLACEHOLDER
// --------------------------
// Option 1 (recommended): open the side panel, click "Settings", and paste your key there.
//   The key is then stored only in this browser profile (chrome.storage.local).
// Option 2: copy config.local.example.js to config.local.js, put your key there and reload
//   the extension. config.local.js is git-ignored, so the key never reaches the repository.
//   Leave the placeholder below as it is: this file is committed.
//
// A key entered in Settings always wins over the value in this file.
// Without any key the extension still works: setup questions, capture, comparison and
// scoring all run locally, and recommendation text falls back to a built-in template.

export const CONFIG = {
  GEMINI_API_KEY: "PASTE_YOUR_GEMINI_API_KEY_HERE",

  // Any Gemini model id that supports generateContent. "gemini-flash-latest" tracks Google's
  // current Flash model; change it in Settings if Google retires the alias.
  GEMINI_MODEL: "gemini-flash-latest",

  GEMINI_ENDPOINT: "https://generativelanguage.googleapis.com/v1beta/models"
};

export const PLACEHOLDER_KEY = "PASTE_YOUR_GEMINI_API_KEY_HERE";
