// SCRUM-19: Smart Pause risk check.
// Compares a new transfer with the account's OWN history and stays quiet on normal payments.
//
// Signals (each with a plain-language reason):
//   new_payee        never paid this account before, or the payee was added in the last 24 hours
//   unusual_amount   much more than this account usually sends, and more than its biggest recent transfer
//   large_share      half or more of the available balance
//   reported_payee   other customers have reported this account to OCBC
//
// Smart Pause only steps in when signals stack up (2 by default; the customer can choose 1, 2 or 3
// in their extension settings), or when the payee has been reported by other customers.
// It never blocks: the customer can always go ahead.
// The score (0-100) is the "transaction risk" used by the SCRUM-56 final risk score.

const PAUSE_AT_SIGNALS = 2;
const POINTS = { new_payee: 25, unusual_amount: 30, large_share: 25, reported_payee: 50 };
const HISTORY_DAYS = 180;          // the history the model loads (6 months)
const NEW_PAYEE_HOURS = 24;        // a payee added this recently still counts as new
const UNUSUAL_TIMES_USUAL = 3;     // "unusual" = at least 3 times the usual transfer...
const UNUSUAL_FLOOR = 200;         // ...and never for small amounts like S$50
const NO_HISTORY_LARGE = 1000;     // with fewer than 3 past transfers, S$1,000+ counts as unusual
const LARGE_SHARE = 0.5;           // half the available balance or more

// "UOB 451-302-2291" and "451 3022 291" are the same account
function accountKey(account) {
  return String(account || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function money(n) {
  const v = Number(n);
  return `S$${v.toLocaleString("en-SG", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function ago(from, now) {
  const minutes = Math.max(0, Math.round((now - new Date(from)) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
}

/**
 * @param transfer { payee_name, payee_account, amount }
 * @param context  {
 *   balance:  available balance before this transfer,
 *   history:  completed transfers in the last 6 months [{ payee_account, amount, created_at }],
 *   payee:    the saved payee { added_at } or null if it isn't saved yet,
 *   reports:  how many other customers reported this payee account,
 *   pauseAt:  how many signals must stack up (the customer's setting, 1-3; default 2),
 *   now:      Date (for tests)
 * }
 * @returns { score, pause, signals: [{ code, reason }], reasons, usual_amount }
 */
function assessTransfer(transfer, context = {}) {
  const amount = Number(transfer.amount);
  const name = transfer.payee_name || "This payee";
  const key = accountKey(transfer.payee_account);
  const history = (context.history || []).map((t) => ({ ...t, amount: Number(t.amount) }));
  const now = context.now || new Date();
  const signals = [];

  // 1. New payee
  const paidBefore = history.some((t) => accountKey(t.payee_account) === key);
  const addedAt = context.payee && context.payee.added_at ? new Date(context.payee.added_at) : null;
  const addedRecently = addedAt && now - addedAt < NEW_PAYEE_HOURS * 3600 * 1000;
  if (addedRecently) {
    signals.push({ code: "new_payee", reason: `${name} was added as a payee ${ago(addedAt, now)}` });
  } else if (!paidBefore) {
    signals.push({ code: "new_payee", reason: `You have never sent money to ${name} before` });
  }

  // 2. Unusual amount for this account
  const amounts = history.map((t) => t.amount);
  const usual = median(amounts);
  const biggest = amounts.length ? Math.max(...amounts) : 0;
  if (amounts.length >= 3) {
    if (amount >= Math.max(UNUSUAL_FLOOR, usual * UNUSUAL_TIMES_USUAL) && amount > biggest) {
      signals.push({
        code: "unusual_amount",
        reason: `${money(amount)} is much more than you usually send (usually about ${money(Math.round(usual))}, and at most ${money(biggest)} in the last 6 months)`,
      });
    }
  } else if (amount >= NO_HISTORY_LARGE) {
    signals.push({ code: "unusual_amount", reason: `${money(amount)} is a large amount, and you have made few transfers from this account` });
  }

  // 3. Large share of the balance
  const balance = Number(context.balance);
  if (balance > 0 && amount / balance >= LARGE_SHARE) {
    const share = Math.round((amount / balance) * 100);
    signals.push({
      code: "large_share",
      reason: share >= 100 ? "It would use all of your available balance" : `It is ${share}% of your available balance`,
    });
  }

  // 4. Reported by other customers
  const reports = Number(context.reports) || 0;
  if (reports > 0) {
    signals.push({
      code: "reported_payee",
      reason: `${reports === 1 ? "Another customer has" : `${reports} other customers have`} reported this account to OCBC`,
    });
  }

  const score = Math.min(100, signals.reduce((sum, s) => sum + POINTS[s.code], 0));
  const pauseAt = [1, 2, 3].includes(Number(context.pauseAt)) ? Number(context.pauseAt) : PAUSE_AT_SIGNALS;
  const pause = signals.length >= pauseAt || signals.some((s) => s.code === "reported_payee");

  return { score, pause, signals, reasons: signals.map((s) => s.reason), usual_amount: amounts.length ? Math.round(usual) : null };
}

/**
 * Loads the account's history and the customer's settings from the database and runs the check.
 * Used by the transfer API and by Quick Scam Check (SCRUM-56 transaction risk),
 * so the transaction risk always comes from the server, never from the browser.
 * @returns { assessment, account, payee, enabled }
 *   account is null if the customer has no bank account yet;
 *   enabled is false if they turned the extension or Smart Pause off (the check still runs)
 */
async function assessForUser(userId, transfer) {
  // loaded here so the check itself can be tested without a database
  const transferModel = require("../models/transferModel");
  const settingsModel = require("../models/settingsModel");
  const key = accountKey(transfer.payee_account);
  const [account, history, payees, reports, settings] = await Promise.all([
    transferModel.getAccount(userId),
    transferModel.getTransferHistory(userId, HISTORY_DAYS),
    transferModel.getSavedPayees(userId),
    key ? transferModel.countReportsForAccount(key, userId) : 0,
    settingsModel.getSettings(userId),
  ]);
  const payee = payees.find((p) => accountKey(p.payee_account) === key) || null;
  const assessment = assessTransfer(transfer, {
    balance: account ? account.balance : 0,
    history,
    payee,
    reports,
    pauseAt: settings.pause_threshold,
  });
  const enabled = Boolean(settings.extension_on && settings.features.pause);
  return { assessment, account, payee, enabled };
}

module.exports = {
  PAUSE_AT_SIGNALS,
  POINTS,
  HISTORY_DAYS,
  accountKey,
  money,
  assessTransfer,
  assessForUser,
};
