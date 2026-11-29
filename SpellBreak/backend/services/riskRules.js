// SCRUM-56: AI-scam rules and the final risk score.
//
// The AI agents (services/ai) judge the content. These rules sit on top and do not rely
// only on the AI, so a convincing deepfake that fools the AI can still be caught.
//
//   1. Public-figure rule:  a public figure + an investment or money request
//                           = "a common deepfake format"
//   2. Known-person rule:   claims to be family, your boss or an officer + a money request
//                           = never below "Some scam signs", and the first safe action is
//                             always "call them back on a saved number"
//   3. Payee match:         an account, phone number or name in the content matches the
//                           payee of the payment = strongest signal
//   4. Scoring:             final = max(transaction risk, content and deepfake score)
//                           The AI and deepfake scores can raise the risk but never lower it.
//
// Pure functions only (no database, no Express, no AI calls), so every rule is easy to test.

const LEVELS = ["no_common_signs", "some_signs", "likely_scam"];

// Score bands for the 3 levels (never "safe")
const LIKELY_SCAM = 80;
const SOME_SIGNS = 50;

// Where the content score starts, from the AI's own verdict
const AI_BASE = { likely_scam: 80, some_signs: 55, no_common_signs: 15 };

const POINTS = {
  publicFigure: 25,
  knownPerson: 20,
  personalDetails: 10,
  deepfakeSome: 15, // deepfake scan 0.4 to 0.7
};
const DEEPFAKE_STRONG = 0.7; // deepfake scan at or above this = at least "Likely scam"
const DEEPFAKE_SOME = 0.4;
const PAYEE_MATCH_SCORE = 95;

const CALL_BACK = "Call them back on the number already saved in your phone before you do anything.";

// ---------- Word lists ----------
// Simulated list of the kinds of public figures scammers fake. Titles, not real people's names,
// so the rule works for any minister or celebrity. Add more here as new scams appear.
const PUBLIC_FIGURE_RE = new RegExp(
  `\\b(${[
    "prime minister", "deputy prime minister", "senior minister", "minister", "mp",
    "president", "mas", "central bank", "governor", "ceo", "billionaire", "tycoon",
    "celebrity", "actor", "actress", "singer", "influencer", "news ?anchor", "as seen on", "finance expert",
  ].join("|")})\\b`,
  "i"
);

const INVESTMENT_RE = /\b(invest(ment|ing)?|returns?|profits?|trading|crypto|bitcoin|forex|shares?|stocks?|dividends?|portfolio|guaranteed|passive income)\b/i;

// A money request needs a money word near an action, so "I'll pay for dinner" doesn't count
const MONEY_ACTION_RE =
  /\b(transfer|send|pay|top[- ]?up|deposit|lend|wire|remit|move)\b[^.?!\n]{0,40}(\$\s?\d|\bmoney\b|\bcash\b|\bfunds?\b|\bsavings\b|\bpaynow\b|safety account|\bvendor\b|\bsupplier\b|\binvoice\b)|(\$\s?\d[\d,.]*k?)[^.?!\n]{0,40}\b(transfer|send|pay|top[- ]?up|deposit|now|urgent(ly)?|asap)\b|\b(safety account|release fee|processing fee|top[- ]?up to (unlock|withdraw))\b/i;
// The AI's own summary of what they want, or the names of the tricks it found
const MONEY_WORDS_RE = /\b(transfer|pay(ment)?|send|top[- ]?up|deposit|invest|buy|money|fee|funds?)\b|\$\s?\d/i;
const MONEY_TRICK_RE = /money request|pay first|top[- ]?up|unusual payment|safety account|fee/i;

// Who the sender claims to be (checked against the AI's "claimed_identity" and the text)
const KNOWN_PERSON_RE =
  /\b(mum|mom|mother|ma|dad|father|pa|son|daughter|brother|sister|uncle|aunt(ie)?|grandma|grandpa|grandson|granddaughter|wife|husband|cousin|friend|colleague|boss|manager|director|supervisor|ceo|cfo|hr|police|officer|inspector|investigator|mas|ministry|government|bank (officer|staff)|ocbc)\b/i;
const CLAIM_RE = /\b(it'?s me|it is me|this is (your|the|inspector|officer)|i am your|i'?m your|from the (police|bank|ministry)|your (son|daughter|boss|manager)|lost my phone|new number)\b/i;

// ---------- Small helpers ----------
const digitsOnly = (s) => String(s || "").replace(/\D/g, "");
const levelRank = (level) => LEVELS.indexOf(level);
const levelFromScore = (score) => (score >= LIKELY_SCAM ? "likely_scam" : score >= SOME_SIGNS ? "some_signs" : "no_common_signs");
const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));

function asksForMoney(ai, text) {
  return (
    MONEY_WORDS_RE.test(ai.requested_action || "") ||
    (ai.tricks || []).some((t) => MONEY_TRICK_RE.test(t.name || "")) ||
    MONEY_ACTION_RE.test(text || "")
  );
}

// ---------- Rule 1: public figure + investment or money ----------
function publicFigureRule(ai, text) {
  const ind = ai.ai_indicators || {};
  const mentions = ind.public_figure_endorsement || PUBLIC_FIGURE_RE.test(`${ai.claimed_identity || ""} ${text || ""}`);
  const investment = ai.scam_type === "deepfake_investment" || INVESTMENT_RE.test(`${ai.requested_action || ""} ${text || ""}`);
  if (!mentions || !(investment || asksForMoney(ai, text))) return null;
  return {
    rule: "public_figure",
    points: POINTS.publicFigure,
    floor: SOME_SIGNS,
    scamType: "deepfake_investment",
    reason: "A public figure promoting an investment or asking for money is a common deepfake format.",
  };
}

// ---------- Rule 2: known person + money ----------
function knownPersonRule(ai, text) {
  const ind = ai.ai_indicators || {};
  const claims =
    ind.claims_known_person ||
    KNOWN_PERSON_RE.test(ai.claimed_identity || "") ||
    (CLAIM_RE.test(text || "") && KNOWN_PERSON_RE.test(text || ""));
  if (!claims || !asksForMoney(ai, text)) return null;
  const who = ai.claimed_identity ? ` (${ai.claimed_identity})` : "";
  return {
    rule: "known_person",
    points: POINTS.knownPerson,
    floor: SOME_SIGNS,
    callBack: true,
    reason: `Someone claiming to be a person you know or trust${who} is asking for money. AI can copy their voice and face.`,
  };
}

// ---------- Rule 3: the content names the payee you're paying ----------
// payment: { payee_name, payee_account, amount } from the payment the customer is about to make
function payeeMatchRule(ai, text, payment) {
  if (!payment) return null;
  const extracted = ai.extracted || {};
  const numbers = [...(extracted.bank_accounts || []), ...(extracted.phone_numbers || [])].map(digitsOnly).filter((d) => d.length >= 6);
  const textDigits = (String(text || "").match(/[\d][\d\s-]{5,}\d/g) || []).map(digitsOnly).filter((d) => d.length >= 6);
  const payeeDigits = digitsOnly(payment.payee_account);

  const accountMatch =
    payeeDigits.length >= 6 &&
    [...numbers, ...textDigits].some((d) => d === payeeDigits || (d.length >= 8 && payeeDigits.length >= 8 && (d.endsWith(payeeDigits) || payeeDigits.endsWith(d))));

  const name = String(payment.payee_name || "").trim();
  const nameMatch = name.length >= 4 && String(text || "").toLowerCase().includes(name.toLowerCase());

  if (!accountMatch && !nameMatch) return null;
  return {
    rule: "payee_match",
    floorScore: PAYEE_MATCH_SCORE,
    reason: accountMatch
      ? "The account in this message is the one you're paying now."
      : `This message names ${name}, the payee you're paying now.`,
  };
}

// ---------- Extra: personal details used to seem real ----------
function personalDetailsRule(ai, text) {
  if (!(ai.ai_indicators || {}).personal_details_used || !asksForMoney(ai, text)) return null;
  return {
    rule: "personal_details",
    points: POINTS.personalDetails,
    reason: "It uses your personal details to seem real, then asks for money.",
  };
}

// ---------- Deepfake scan (SCRUM-55 plugs in here) ----------
function deepfakeRule(deepfakeScore) {
  if (typeof deepfakeScore !== "number") return null;
  if (deepfakeScore >= DEEPFAKE_STRONG) {
    return { rule: "deepfake", floor: LIKELY_SCAM, reason: "The deepfake scan found strong signs the video or voice was made by AI." };
  }
  if (deepfakeScore >= DEEPFAKE_SOME) {
    return { rule: "deepfake", points: POINTS.deepfakeSome, reason: "The deepfake scan found some signs of AI editing." };
  }
  return null;
}

/**
 * Applies the rules to the combined AI result and works out the final score.
 *
 * @param {object} ai       combined AI result (services/ai/agents.combineFindings)
 * @param {object} context  { text, payment: { payee_name, payee_account, amount, transaction_risk, transaction_reasons }, deepfakeScore }
 * @returns the AI result with level, scam_type and safe_actions updated, plus
 *          risk: { score, content_score, transaction_risk, rules, reasons }
 */
function applyRules(ai, context = {}) {
  const text = context.text || "";
  const payment = context.payment || null;

  const fired = [
    publicFigureRule(ai, text),
    knownPersonRule(ai, text),
    personalDetailsRule(ai, text),
    payeeMatchRule(ai, text, payment),
    deepfakeRule(context.deepfakeScore),
  ].filter(Boolean);

  // Content score: starts from the AI's verdict, rules only ever add to it
  let content = AI_BASE[ai.level] ?? AI_BASE.no_common_signs;
  fired.forEach((r) => {
    content += r.points || 0;
  });
  fired.forEach((r) => {
    if (r.floor) content = Math.max(content, r.floor);
    if (r.floorScore) content = Math.max(content, r.floorScore);
  });
  content = clamp(content);

  // Transaction risk comes from Smart Pause (SCRUM-19). Final = the higher of the two.
  const transactionRisk = payment && typeof payment.transaction_risk === "number" ? clamp(payment.transaction_risk) : null;
  const score = Math.max(content, transactionRisk ?? 0);

  // The level can only go up from what the AI said, never down
  let level = levelFromScore(score);
  if (levelRank(level) < levelRank(ai.level)) level = ai.level;

  // Reasons, in plain words, for the Risk Explainer and staff
  const reasons = [];
  const nTricks = (ai.tricks || []).length;
  reasons.push(
    ai.level === "likely_scam"
      ? `The AI check found clear scam patterns${nTricks ? ` (${nTricks} ${nTricks === 1 ? "trick" : "tricks"})` : ""}.`
      : ai.level === "some_signs"
        ? `The AI check found some scam signs${nTricks ? ` (${nTricks} ${nTricks === 1 ? "trick" : "tricks"})` : ""}.`
        : "The AI check found no common scam signs."
  );
  fired.forEach((r) => reasons.push(r.reason));
  // SCRUM-19: what looks unusual about the payment itself, from the account's own history
  const smartPauseReasons = transactionRisk !== null ? (payment.transaction_reasons || []).filter(Boolean) : [];
  if (smartPauseReasons.length) smartPauseReasons.forEach((r) => reasons.push(`Smart Pause: ${r}.`));
  else if (transactionRisk !== null && transactionRisk > content) {
    reasons.push("The payment itself looks unusual for this account (Smart Pause).");
  }

  // Scam type: keep the AI's specific type, fill it in when the AI had none
  let scamType = ai.scam_type;
  const typed = fired.find((r) => r.scamType);
  if (typed && ["none", "other", "ai_phishing_message"].includes(scamType)) scamType = typed.scamType;
  if (scamType === "none" && level !== "no_common_signs") scamType = "other";

  // Known person: the first safe action is always to call them back on a saved number
  let safeActions = [...(ai.safe_actions || [])];
  if (fired.some((r) => r.callBack)) {
    safeActions = [CALL_BACK, ...safeActions.filter((a) => !/saved/i.test(a))].slice(0, 4);
  }

  return {
    ...ai,
    level,
    scam_type: scamType,
    safe_actions: safeActions,
    risk: {
      score,
      content_score: content,
      transaction_risk: transactionRisk,
      rules: fired.map((r) => r.rule),
      reasons,
    },
  };
}

module.exports = {
  LIKELY_SCAM,
  SOME_SIGNS,
  AI_BASE,
  POINTS,
  PAYEE_MATCH_SCORE,
  CALL_BACK,
  levelFromScore,
  publicFigureRule,
  knownPersonRule,
  payeeMatchRule,
  personalDetailsRule,
  deepfakeRule,
  applyRules,
};
