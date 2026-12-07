const qrModel = require("../models/qrModel");
const transferModel = require("../models/transferModel");
const settingsModel = require("../models/settingsModel");
const caseModel = require("../models/caseModel");
const qrCheck = require("../services/qrCheck");
const money = require("../services/money");
const caseReport = require("../services/caseReport");
const caseRules = require("../services/caseRules");
const { accountKey } = require("../services/smartPause");
const { accountFor } = require("./transferController");

// SCRUM-49: QR payment check. The server reads the QR and decides; the phone only shows the answer.

// Who the QR pays, the way the customer sees it
function qrOut(qr) {
  return {
    kind: qr.kind,
    payee: qrCheck.describePayee(qr),
    name: qr.kind === "paynow" ? qr.name : null,
    amount: qr.kind === "paynow" ? qr.amount : null,
    editable: qr.kind === "paynow" ? qr.editable || !qr.amount : false,
    reference: qr.kind === "paynow" ? qr.reference : null,
    url: qr.kind === "website" ? qr.url : null,
  };
}

// Paid before? Reported by others? (only payment QRs have a payee to look up)
async function lookups(userId, qr) {
  if (qr.kind !== "paynow") return { paidBefore: false, reports: 0 };
  const key = accountKey(qrCheck.payeeAccount(qr));
  const [paidBefore, transferReports, qrReports] = await Promise.all([
    transferModel.hasPaidPayee(userId, key),
    transferModel.countReportsForAccount(key, userId),
    qrModel.countQrReports(key, userId),
  ]);
  return { paidBefore, reports: transferReports + qrReports };
}

// QR protection turned off: SpellBreak stays quiet on payment QRs (it still can't pay a website)
function quietIfOff(verdict, qr, protectionOn) {
  if (protectionOn || qr.kind !== "paynow") return verdict;
  return { verdict: "ok", code: "protection_off", title: "Scam protection is off", detail: "" };
}

// POST /api/qr/check
async function checkQr(req, res) {
  try {
    const qr = qrCheck.parseQr(req.body.payload);
    const settings = await settingsModel.getSettings(req.user.id);
    const protectionOn = Boolean(settings.extension_on && settings.features.qr);
    const context = await lookups(req.user.id, qr);
    const verdict = quietIfOff(qrCheck.assessQr(qr, context), qr, protectionOn);

    const id = await qrModel.createQrCheck(req.user.id, {
      payload: req.body.payload,
      qr_kind: qr.kind,
      payee_type: qr.payeeType,
      payee_account: qrCheck.payeeAccount(qr),
      payee_name: qr.name,
      amount: qr.amount,
      verdict: verdict.verdict,
      verdict_code: verdict.code,
      protection_on: protectionOn,
    });
    res.status(201).json({ id, protectionOn, qr: qrOut(qr), verdict });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't check this QR. Please try again." });
  }
}

// PUT /api/qr/:id/purpose
async function setPurpose(req, res) {
  try {
    const row = await qrModel.getQrCheck(req.params.id, req.user.id);
    if (!row) return res.status(404).json({ error: "QR check not found" });
    if (row.user_action) return res.status(409).json({ error: "You already decided on this QR." });

    const qr = qrCheck.parseQr(row.payload);
    const context = await lookups(req.user.id, qr);
    const verdict = quietIfOff(qrCheck.assessQr(qr, { ...context, purpose: req.body.purpose }), qr, row.protection_on);
    await qrModel.setPurpose(row.id, req.user.id, req.body.purpose, verdict.verdict, verdict.code);
    res.json({ id: row.id, purpose: req.body.purpose, verdict });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't check this QR. Please try again." });
  }
}

// POST /api/qr/:id/decision - Pay (a real payment), Cancel, or Report this QR (a real case)
async function decideQr(req, res) {
  try {
    const row = await qrModel.getQrCheck(req.params.id, req.user.id);
    if (!row) return res.status(404).json({ error: "QR check not found" });
    if (row.user_action) return res.status(409).json({ error: `You already ${row.user_action} this QR.` });
    const qr = qrCheck.parseQr(row.payload);
    const { action } = req.body;

    if (action === "cancel") {
      await qrModel.recordDecision(row.id, req.user.id, "cancelled");
      return res.json({ action: "cancelled" });
    }

    if (action === "report") {
      const purpose = qrCheck.PURPOSES[row.purpose];
      const verdict = qrCheck.assessQr(qr, { ...(await lookups(req.user.id, qr)), purpose: row.purpose });
      const data = caseReport.buildCaseFromQr(row, qr, verdict, purpose ? purpose.label : null);
      const caseId = await caseModel.createCase(req.user.id, data, caseRules.priorityFromRisk(data.risk_score));
      await qrModel.recordDecision(row.id, req.user.id, "reported", { caseId });
      return res.status(201).json({ action: "reported", id: caseId, ref: caseRules.caseRef(caseId) });
    }

    // Pay: a real payment from the customer's account
    if (qr.kind !== "paynow") return res.status(400).json({ error: "This QR can't be paid. It isn't a payment QR." });
    const amount = qr.amount && !qr.editable ? qr.amount : req.body.amount || qr.amount;
    if (!amount) return res.status(400).json({ error: "Enter the amount to pay." });
    // The amount can come from inside the QR, so it gets the same limits as POST /api/transfers
    if (!money.isValidPayment(amount)) {
      return res.status(400).json({ error: "This QR's amount isn't a valid payment. Don't pay it, and ask for a new QR." });
    }
    const account = await accountFor(req.user.id);
    if (amount > account.balance) return res.status(400).json({ error: "You don't have enough money in your account for this payment." });

    const payee = qrCheck.describePayee(qr);
    const transfer = { payee_name: (qr.name || payee.detail).slice(0, 100), payee_account: qrCheck.payeeAccount(qr), amount };
    const transferId = await transferModel.createTransfer(req.user.id, transfer, "completed");
    await qrModel.recordDecision(row.id, req.user.id, "paid", { transferId });
    res.status(201).json({
      action: "paid",
      // "Pay anyway" after a warning is logged too: the row keeps the verdict it was paid against
      paidAnyway: ["stop", "pause", "gentle"].includes(row.verdict),
      transfer: { id: transferId, payee_name: transfer.payee_name, amount },
      balance: Math.round((account.balance - amount) * 100) / 100,
    });
  } catch (error) {
    if (error instanceof transferModel.InsufficientFundsError) {
      return res.status(400).json({ error: "You don't have enough money in your account for this payment." });
    }
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't finish this. Please try again." });
  }
}

module.exports = {
  checkQr,
  setPurpose,
  decideQr,
};
