// SCRUM-28: matches a check's findings to the closest known AI-scam type in the library
// (ScamTypes table, loaded by database/migrations/scrum28_scam_library.sql).
//
// How a type scores:
//   +3    the AI picked this type itself (scam_type)
//   +1    each word that points to this type (who they claim to be, what they talk about), up to 3
//   +0.75 each of the type's usual tricks found in the check
//   +0.5  the check came in through a channel this scam usually uses (e.g. a video call)
//   +2/+1 the AI's indicators: a famous face points to an investment pitch; someone you know points
//         to the family, boss and friend types
// The best type needs CLOSE_MATCH points to be called a close match and POSSIBLE_MATCH to be shown at all.
// A check with no common signs is never matched to a scam type.

const CLOSE_MATCH = 4.5;
const POSSIBLE_MATCH = 2.5;
const POINTS = { aiPick: 3, word: 1, maxWords: 3, trick: 0.75, channel: 0.5, publicFigure: 2, knownPerson: 1 };
const KNOWN_PERSON_TYPES = ["voice_clone_family", "deepfake_executive", "fake_friend_code"];
const CACHE_MS = 10 * 60 * 1000;

// Where the check came from -> library channel
function channelOf({ source = "", mediaType = "" } = {}) {
  if (mediaType === "video" || /video/i.test(source)) return "video_call";
  if (mediaType === "audio") return /call/i.test(source) ? "voice_call" : "voice_note";
  if (/phone call/i.test(source)) return "voice_call";
  if (mediaType === "image") return "image";
  return "message";
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whole-word (or whole-phrase) match, so "ma" doesn't match "manager"
function hasWord(haystack, word) {
  const w = word.toLowerCase().trim();
  if (!w) return false;
  const start = /^\w/.test(w) ? "\\b" : "";
  const end = /\w$/.test(w) ? "\\b" : "";
  return new RegExp(`${start}${escapeRe(w)}${end}`, "i").test(haystack);
}

// Everything the matcher may look at: the AI's findings plus the masked text (never the original)
function haystackOf(result, texts = []) {
  const tricks = (result.tricks || []).map((t) => `${t.name} ${t.quote || ""}`);
  return [result.claimed_identity, result.requested_action, ...tricks, ...(result.ai_indicators?.ai_generated_signs || []), ...texts]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
}

function scoreType(type, result, haystack, channel) {
  let score = 0;
  if (result.scam_type === type.code) score += POINTS.aiPick;

  const words = type.who_words.filter((w) => hasWord(haystack, w));
  score += Math.min(words.length, POINTS.maxWords) * POINTS.word;

  const tricks = type.usual_tricks.map((t) => ({ name: t.name, found: t.words.some((w) => hasWord(haystack, w)) }));
  score += tricks.filter((t) => t.found).length * POINTS.trick;

  if (type.channels.includes(channel)) score += POINTS.channel;

  const ind = result.ai_indicators || {};
  if (ind.public_figure_endorsement && type.code === "deepfake_investment") score += POINTS.publicFigure;
  if (ind.claims_known_person && KNOWN_PERSON_TYPES.includes(type.code)) score += POINTS.knownPerson;

  return { score, tricks };
}

/**
 * @param result  the final check result (level, scam_type, tricks, claimed_identity, ...)
 * @param library scam types from the ScamTypes table
 * @param context { texts: masked text, note and transcript; source; mediaType }
 * @returns { code, name, explanation, strength: "close" | "possible", usual_tricks: [{ name, found }] } or null
 */
function matchScamType(result, library, context = {}) {
  if (!result || result.level === "no_common_signs" || !Array.isArray(library) || !library.length) return null;
  const haystack = haystackOf(result, context.texts);
  const channel = channelOf(context);

  let best = null;
  library.forEach((type, order) => {
    const { score, tricks } = scoreType(type, result, haystack, channel);
    if (!best || score > best.score) best = { type, score, tricks, order };
  });
  if (!best || best.score < POSSIBLE_MATCH) return null;

  return {
    code: best.type.code,
    name: best.type.name,
    explanation: best.type.explanation,
    strength: best.score >= CLOSE_MATCH ? "close" : "possible",
    usual_tricks: best.tricks,
  };
}

// ---------- The library from the database, kept for a few minutes ----------
let cached = null;
let cachedAt = 0;

async function getLibrary() {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const scamTypeModel = require("../models/scamTypeModel"); // loaded here so the matcher can be tested without a database
  cached = await scamTypeModel.getAllScamTypes();
  cachedAt = Date.now();
  return cached;
}

// The library name for a scam type code (e.g. "Deepfake boss or manager"), or null
async function nameFor(code, loadLibrary = getLibrary) {
  if (!code) return null;
  try {
    const type = (await loadLibrary()).find((t) => t.code === code);
    return type ? type.name : null;
  } catch (error) {
    return null;
  }
}

/**
 * Adds result.match. Never throws: if the library can't be loaded, the check still goes back without a match.
 * The matched type becomes the scam type when the AI could only say "other", or when the match is close
 * (the evidence beat the AI's own pick), so the saved type and the one the customer sees agree.
 */
async function attachMatch(result, context, loadLibrary = getLibrary) {
  try {
    result.match = matchScamType(result, await loadLibrary(), context);
  } catch (error) {
    console.error("Scam library error:", error.message);
    result.match = null;
  }
  if (result.match && (result.scam_type === "other" || result.match.strength === "close")) {
    result.scam_type = result.match.code;
  }
  return result;
}

module.exports = {
  CLOSE_MATCH,
  POSSIBLE_MATCH,
  channelOf,
  hasWord,
  matchScamType,
  attachMatch,
  nameFor,
};
