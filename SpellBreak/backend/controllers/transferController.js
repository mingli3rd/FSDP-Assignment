const transferModel = require("../models/transferModel");
const smartPause = require("../services/smartPause");

// SCRUM-19: Smart Pause on the (simulated) bank transfer.
// The server decides whether to pause, from the account's own history. It never blocks:
// the customer can always go ahead after the pause.

// Every customer gets a (simulated) account the first time they use it: no history and no payees yet
const OPENING_BALANCE = 10000;

async function accountFor(userId) {
  const account = await transferModel.getAccount(userId);
  if (account) return account;
  await transferModel.openAccount(userId, OPENING_BALANCE);
  return transferModel.getAccount(userId);
}

// Shown on the account screen: only the last 4 digits of each account number
function maskAccount(account) {
  const digits = String(account || "").replace(/\D/g, "");
  return digits.length > 4 ? `••• ${digits.slice(-4)}` : digits;
}

function transferOut(t) {
  return { ...t, payee_account: maskAccount(t.payee_account) };
}

// GET /api/account - balance, saved payees and recent transfers
async function getAccount(req, res) {
  try {
    const account = await accountFor(req.user.id);
    const [payees, recent] = await Promise.all([
      transferModel.getSavedPayees(req.user.id),
      transferModel.getRecentTransfers(req.user.id, 5),
    ]);
    res.json({
      account_name: account.account_name,
      balance: account.balance,
      // The full number is needed to pay a saved payee, so it is sent only for the customer's own payees
      payees: payees.map((p) => ({ id: p.id, payee_name: p.payee_name, payee_account: p.payee_account, masked: maskAccount(p.payee_account) })),
      recent: recent.map(transferOut),
    });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't load your account." });
  }
}

// POST /api/transfers/check - would Smart Pause step in? (nothing is saved)
async function checkTransfer(req, res) {
  try {
    await accountFor(req.user.id);
    const { assessment } = await smartPause.assessForUser(req.user.id, req.body);
    res.json({ smart_pause: assessment });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't check this transfer." });
  }
}

// POST /api/transfers - make a transfer. Smart Pause pauses it if the signals stack up.
async function createTransfer(req, res) {
  const transfer = { payee_name: req.body.payee_name, payee_account: req.body.payee_account, amount: req.body.amount };
  try {
    await accountFor(req.user.id);
    const { assessment, account, payee, enabled } = await smartPause.assessForUser(req.user.id, transfer);
    if (transfer.amount > account.balance) {
      return res.status(400).json({ error: "You don't have enough money in your account for this transfer." });
    }

    // A new payee is saved when it is first paid, like a real banking app
    if (!payee) await transferModel.savePayee(req.user.id, transfer.payee_name, transfer.payee_account);

    // Extension or Smart Pause turned off in the customer's settings: the check still runs, but nothing is paused
    const pause = enabled && assessment.pause;
    const status = pause ? "paused" : "completed";
    const id = await transferModel.createTransfer(req.user.id, transfer, status, assessment.reasons);

    res.status(201).json({
      transfer: { id, ...transferOut(transfer), status },
      smart_pause: { ...assessment, enabled },
      balance: pause ? account.balance : Math.round((account.balance - transfer.amount) * 100) / 100,
    });
  } catch (error) {
    if (error instanceof transferModel.InsufficientFundsError) {
      return res.status(400).json({ error: "You don't have enough money in your account for this transfer." });
    }
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't make this transfer. Please try again." });
  }
}

// What each Smart Pause choice does to the transfer
const DECISIONS = {
  proceeded: { status: "completed", resolved: true },  // "I know what I'm doing": the money goes
  cancelled: { status: "cancelled", resolved: true },
  reported: { status: "cancelled", resolved: true },   // reported to OCBC, so the money stays
  verified: { status: "paused", resolved: false },     // went to verify first; still waiting
};

// POST /api/transfers/:id/decision
async function decideTransfer(req, res) {
  const { action } = req.body;
  const decision = DECISIONS[action];
  try {
    const transfer = await transferModel.getTransferForUser(req.params.id, req.user.id);
    if (!transfer) return res.status(404).json({ error: "Transfer not found" });
    if (transfer.status !== "paused") {
      return res.status(409).json({ error: `This transfer is already ${transfer.status}.` });
    }
    const links = { caseId: req.body.case_id, checkId: req.body.check_id };
    const updated = await transferModel.recordPauseDecision(transfer.id, req.user.id, action, decision.status, decision.resolved, links);
    if (!updated) return res.status(409).json({ error: "This transfer was already decided." });
    res.json({ transfer: { ...transferOut(transfer), status: decision.status } });
  } catch (error) {
    if (error instanceof transferModel.InsufficientFundsError) {
      return res.status(400).json({ error: "You don't have enough money in your account for this transfer." });
    }
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't save your choice. Please try again." });
  }
}

module.exports = {
  OPENING_BALANCE,
  accountFor,
  maskAccount,
  getAccount,
  checkTransfer,
  createTransfer,
  decideTransfer,
};
