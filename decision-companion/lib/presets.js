// Ready-made criteria for common decisions, shown instantly as tick-boxes during setup.
// type/unit/direction tell Gemini how to read each one from a page when AI is on;
// without AI the person scores them 0-10 themselves.
const J = (label, help) => ({ label, type: "judgment", direction: "higher", help });
const N = (label, unit, direction, help) => ({ label, type: "number", unit, direction, help });
const B = (label, help) => ({ label, type: "boolean", direction: "higher", help });

export const PRESETS = {
  watch: [
    N("Battery life", "days", "higher", "Claimed days on a charge. More is better."),
    J("Display quality", "Brightness, size and sharpness (AMOLED scores well)."),
    J("Health and fitness tracking", "Heart rate, SpO2, sleep, sports modes and their accuracy."),
    B("Bluetooth calling", "Can take calls from the watch."),
    B("Built-in GPS", "Tracks runs without the phone."),
    J("Build and comfort", "Materials, strap and how it feels to wear."),
    J("Water resistance", "IP68 or 5ATM and above scores well."),
    J("Brand and after-sales", "Service network and warranty.")
  ],
  phone: [
    J("Camera quality", "Main, ultra-wide and low-light performance."),
    J("Performance", "Processor class and smoothness for daily use and games."),
    N("Battery capacity", "mAh", "higher", "Bigger battery usually lasts longer."),
    J("Display quality", "Panel type, refresh rate and brightness."),
    N("Software update years", "years", "higher", "How long the phone gets updates."),
    B("5G support", "Works on 5G networks."),
    N("Weight", "g", "lower", "Lighter is easier to carry."),
    J("Brand and after-sales", "Service network and warranty.")
  ],
  audio: [
    J("Sound quality", "Clarity, bass and balance."),
    B("Active noise cancellation", "Has ANC."),
    N("Battery life", "hours", "higher", "Total playtime with the case."),
    J("Call quality", "Microphone clarity on calls."),
    J("Comfort and fit", "Comfort over long use."),
    J("Brand and after-sales", "Service network and warranty.")
  ],
  tv: [
    N("Screen size", "inches", "higher", "Bigger screens score higher."),
    J("Picture quality", "Panel type (OLED, QLED, LED), HDR, brightness."),
    J("Sound quality", "Speaker output and Dolby support."),
    J("Smart features", "OS, apps, voice assistant, casting."),
    N("Refresh rate", "Hz", "higher", "Smoother motion for sports and games."),
    N("Warranty", "years", "higher", "Longer warranty is better.")
  ],
  camera: [
    J("Image quality", "Sensor size, resolution and low-light results."),
    J("Video features", "4K, frame rates, stabilisation."),
    J("Lens options", "Kit lens and available lenses."),
    N("Weight", "g", "lower", "Lighter is easier to carry."),
    N("Battery life", "shots", "higher", "Shots per charge.")
  ],
  appliance: [
    N("Energy rating", "stars", "higher", "BEE star rating; more stars use less power."),
    N("Capacity", "", "higher", "Litres, kg or tons depending on the appliance."),
    J("Performance", "How well it does its main job."),
    J("Noise level", "Quieter is better."),
    N("Warranty", "years", "higher", "Longer warranty is better (check the compressor or motor)."),
    J("Brand and after-sales", "Service network in your city.")
  ],
  vehicle: [
    N("Mileage", "km/l", "higher", "Claimed fuel efficiency or range."),
    J("Safety", "Airbags, ABS, NCAP rating."),
    J("Comfort and space", "Seats, boot space, ride quality."),
    J("Features", "Infotainment, sunroof, connected features."),
    J("Running and service cost", "Maintenance cost and service network."),
    J("Resale value", "How well it holds value.")
  ],
  travel: [
    J("Things to do", "Sights, activities and experiences."),
    J("Getting there", "Direct flights or trains and total travel time."),
    J("Weather at that time", "Pleasant weather for your dates."),
    J("Stay options", "Good hotels or homestays within budget."),
    J("Crowds", "Fewer crowds score higher."),
    J("Food", "Local food and restaurants."),
    J("Safety", "Safe for your group.")
  ],
  home: [
    N("Distance to work", "km", "lower", "Closer is better."),
    N("Carpet area", "sq ft", "higher", "More space is better."),
    B("Parking", "Has covered parking."),
    J("Society amenities", "Gym, pool, security, power backup."),
    N("Deposit", "INR", "lower", "Lower deposit is better."),
    J("Neighbourhood", "Shops, hospitals, schools nearby.")
  ],
  education: [
    J("Placements", "Average package and companies that hire."),
    J("Faculty and teaching", "Quality of faculty and teaching."),
    J("Reputation and rankings", "NIRF and other rankings."),
    J("Location", "City, commute and hostel."),
    N("Duration", "months", "lower", "Shorter is better, if that matters to you.")
  ],
  job: [
    N("Salary", "INR/year", "higher", "Fixed CTC."),
    J("Growth", "Learning and promotion path."),
    J("Work-life balance", "Hours and flexibility."),
    J("Company stability", "Funding, profitability, reputation."),
    J("Location and commute", "Office location or remote options."),
    J("Team and manager", "What you know about the team.")
  ],
  insurance: [
    N("Cover amount", "INR", "higher", "Sum insured."),
    N("Claim settlement ratio", "%", "higher", "Higher is better."),
    N("Network hospitals", "", "higher", "Cashless hospitals near you."),
    J("Waiting periods and exclusions", "Shorter waiting periods and fewer exclusions score higher.")
  ],
  furniture: [
    J("Comfort", "How it feels in daily use."),
    J("Build quality", "Materials and sturdiness."),
    J("Size and fit", "Fits your space."),
    N("Warranty", "years", "higher", "Longer warranty is better."),
    J("Looks", "Design and finish.")
  ]
};

export const GENERIC = [
  J("Quality", "How well made it is and how well it does its job."),
  J("Value for money", "What you get for the price."),
  J("Reviews and reputation", "What other people say."),
  J("After-sales support", "Warranty and service."),
  J("Convenience", "Ease of buying, delivery or access.")
];

export function presetsFor(topicIds = []) {
  for (const t of topicIds) if (PRESETS[t]) return PRESETS[t].map((x) => ({ ...x }));
  return GENERIC.map((x) => ({ ...x }));
}

const key = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Add AI suggestions that aren't already in the list (by similar label).
export function mergeSuggestions(list, more) {
  const have = new Set(list.map((x) => key(x.label)));
  const out = list.slice();
  (more || []).forEach((m) => {
    if (!m || !m.label) return;
    const k = key(m.label);
    if (have.has(k) || [...have].some((h) => h.includes(k) || k.includes(h))) return;
    have.add(k);
    out.push({ label: String(m.label).slice(0, 40), type: ["number", "boolean", "judgment"].includes(m.type) ? m.type : "judgment", unit: m.unit || null, direction: m.direction === "lower" ? "lower" : "higher", help: m.help ? String(m.help).slice(0, 160) : "", fromAi: true });
  });
  return out.slice(0, 12);
}

// ---- Cleaning up criteria people type ------------------------------------------------
// "more batery life" -> "Battery life" (days, higher is better); "heath tracker" -> "Health and fitness tracking".

const FILLER = new Set(["more", "good", "better", "best", "long", "longer", "high", "higher", "great", "nice", "strong", "should", "be", "have", "has", "a", "an", "the", "is", "very", "must", "need", "want", "with", "of", "and", "for"]);

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

const ALL = () => [...Object.values(PRESETS).flat(), ...GENERIC];
// Extra words that point at a preset even when the label differs.
const SYNONYMS = {
  "Battery life": ["battery", "charge", "backup"],
  "Health and fitness tracking": ["health", "fitness", "tracker", "tracking", "heart", "spo2", "sleep", "steps"],
  "Water resistance": ["water", "waterproof", "resistant", "resistance", "swim", "swimming", "ip68", "atm"],
  "Build and comfort": ["comfort", "comfortable", "build", "strap", "wear", "lightweight"],
  "Display quality": ["display", "screen", "amoled", "brightness"],
  "Brand and after-sales": ["brand", "service", "warranty", "after"],
  "Camera quality": ["camera", "photos", "photo"],
  "Sound quality": ["sound", "audio", "bass"]
};

function vocabulary() {
  const v = new Set();
  ALL().forEach((p) => p.label.toLowerCase().split(/[^a-z0-9]+/).forEach((w) => w.length > 2 && v.add(w)));
  Object.values(SYNONYMS).flat().forEach((w) => v.add(w));
  return [...v];
}

function fixWord(w, vocab) {
  if (w.length < 4 || vocab.includes(w)) return w;
  let best = null;
  vocab.forEach((x) => { const d = lev(w, x); if (d <= (w.length > 6 ? 2 : 1) && (!best || d < best.d)) best = { x, d }; });
  return best ? best.x : w;
}

// Returns a criterion suggestion: a known preset when the typed text clearly means one,
// otherwise the typed text with spelling fixed and tidy capitalisation.
export function normalizeCriterion(text, topicIds = [], extra = []) {
  // extra: suggestions already on screen (some come from Gemini), so a typo of one of them maps to it.
  const vocab = [...new Set([...vocabulary(), ...extra.flatMap((p) => String(p.label || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2))])];
  const words = String(text || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => fixWord(w, vocab));
  const core = words.filter((w) => !FILLER.has(w));
  if (!core.length) return null;
  // Generic words like "quality" shouldn't decide the match when a more specific word is present.
  const WEAK = new Set(["quality", "life", "level", "options", "value", "good"]);
  const strong = core.filter((w) => !WEAK.has(w));
  const matchWords = strong.length ? strong : core;
  // Prefer presets for the decision's topic, then any preset.
  const pool = [...extra.filter((p) => p && p.label), ...presetsFor(topicIds), ...ALL()];
  let best = null;
  pool.forEach((p) => {
    const pw = new Set([...p.label.toLowerCase().split(/[^a-z0-9]+/).filter((w) => !FILLER.has(w)), ...(SYNONYMS[p.label] || [])]);
    const hits = matchWords.filter((w) => pw.has(w)).length;
    const score = hits / matchWords.length;
    if (hits && (!best || score > best.score)) best = { p, score };
  });
  if (best && best.score >= 0.5) return { ...best.p, typed: text };
  const label = core.join(" ");
  return { label: label.charAt(0).toUpperCase() + label.slice(1, 40), type: "judgment", direction: "higher", help: "Added by you.", custom: true, typed: text };
}
