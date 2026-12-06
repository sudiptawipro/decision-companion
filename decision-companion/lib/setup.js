// Local (no-AI) understanding of the decision description, and follow-up questions.
import { USES, MUST_HAVES } from "./scoring.js";

export function parseBudget(text) {
  if (!text) return null;
  const t = text.toLowerCase().replace(/,/g, "");
  const m = t.match(/(?:under|below|less than|upto|up to|within|max(?:imum)?|budget(?: of| is)?|around|about|~)\s*(?:rs\.?|₹|inr)?\s*(\d+(?:\.\d+)?)\s*(k|thousand|l|lakh|lakhs|lac)?\b/) ||
    t.match(/(?:rs\.?|₹|inr)\s*(\d+(?:\.\d+)?)\s*(k|thousand|l|lakh|lakhs|lac)?\b/) ||
    t.match(/\b(\d+(?:\.\d+)?)\s*(k|lakh|lakhs|lac)\b/);
  if (!m) return null;
  let v = parseFloat(m[1]);
  const u = m[2] || "";
  if (/^k|thousand/.test(u)) v *= 1000;
  else if (/^l/.test(u)) v *= 100000;
  if (v < 1000) return null;
  return Math.round(v);
}

const USE_WORDS = {
  office: /\b(office|work|excel|browsing|emails?|zoom|meetings?)\b/,
  student: /\b(college|student|studies|study|school|university|classes)\b/,
  programming: /\b(coding|programming|developer|software|code|data science|machine learning|ml)\b/,
  creative: /\b(video editing|photo editing|editing|premiere|photoshop|lightroom|design|creative|3d|blender)\b/,
  gaming: /\b(gaming|games?|valorant|gta|fps)\b/,
  travel: /\b(travel|travelling|traveling|commute|on the go|portable)\b/
};
const MUST_WORDS = {
  battery: /\b(long battery|battery life|good battery|all[- ]day)\b/,
  light: /\b(light ?weight|light|thin|slim|portable)\b/,
  bigscreen: /\b(big screen|large screen|15\.6|16 ?inch|17 ?inch)\b/,
  gpu: /\b(rtx|dedicated graphics|graphics card|gpu)\b/,
  windows: /\bwindows\b/,
  mac: /\b(mac|macbook|macos)\b/
};

export function localUnderstand(description) {
  const d = (description || "").toLowerCase();
  const isLaptop = /\b(laptop|notebook|macbook|chromebook|ultrabook)\b/.test(d);
  const budgetMax = parseBudget(description);
  const uses = isLaptop ? Object.keys(USE_WORDS).filter((k) => USE_WORDS[k].test(d)) : [];
  const mustHaves = isLaptop ? Object.keys(MUST_WORDS).filter((k) => MUST_WORDS[k].test(d)) : [];
  if (uses.includes("gaming") && !mustHaves.includes("gpu")) mustHaves.push("gpu");
  const title = isLaptop ? "Choosing a laptop" : titleFrom(description);
  const questions = [];
  if (!budgetMax) questions.push({ id: "budget", text: "What is the most you want to spend?" });
  if (isLaptop) {
    if (!uses.length) questions.push({ id: "uses", text: "What will you mostly use it for?" });
    questions.push({ id: "mustHaves", text: "Anything you will not compromise on?" });
  } else {
    questions.push({ id: "criteria", text: "Which of these matter most to you? Tick a few, or add your own." });
    questions.push({ id: "dealbreakers", text: "Anything that would rule an option out?" });
  }
  return { title, category: isLaptop ? "laptop" : "general", budgetMax, uses, mustHaves, criteria: [], questions: questions.slice(0, 3) };
}

function titleFrom(description) {
  const d = (description || "").trim();
  if (!d) return "My decision";
  const m = d.match(/(?:buy|choose|choosing|pick|get|need|want|looking for)\s+(?:a|an|the|some)?\s*([a-z][a-z \-]{2,30})/i);
  if (m) return "Choosing " + m[1].trim().split(/\s+/).slice(0, 3).join(" ");
  return d.split(/[.,\n]/)[0].slice(0, 40);
}

export const USE_OPTIONS = USES.map((u) => ({ id: u.id, label: u.label }));
export const MUST_OPTIONS = MUST_HAVES.map((m) => ({ id: m.id, label: m.label }));
