const caseModel = require("../models/caseModel");
const caseRules = require("../services/caseRules");
const checkModel = require("../models/checkModel");
const caseReport = require("../services/caseReport");
const scamLibrary = require("../services/scamLibrary");

// SCRUM-26: a customer sends a report. Saves it as a new case for staff to triage.
async function createCase(req, res) {
  try {
    const priority = caseRules.priorityFromRisk(req.body.risk_score);
    const id = await caseModel.createCase(req.user.id, req.body, priority);

    res.status(201).json({
      id,
      ref: caseRules.caseRef(id),
      message: "Sent to OCBC. The triage team will review your case.",
    });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error sending your report" });
  }
}

// SCRUM-25: every reported case, plus the numbers for the tiles and tabs
async function listCases(req, res) {
  try {
    const [rows, triageSeconds] = await Promise.all([caseModel.listCases(), caseModel.getTriageSeconds()]);
    const cases = rows.map(caseRules.formatCase);

    res.status(200).json({ cases, summary: caseRules.summarise(cases, triageSeconds) });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error retrieving cases" });
  }
}

// SCRUM-25 + SCRUM-27: one case with its full audit trail
async function getCase(req, res) {
  try {
    const id = parseInt(req.params.id);
    const row = await caseModel.getCaseById(id);
    if (!row) {
      return res.status(404).json({ error: "Case not found" });
    }

    const events = await caseModel.getCaseEvents(id);
    res.status(200).json({ case: caseRules.formatCase(row), events: events.map(caseRules.formatEvent) });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error retrieving case" });
  }
}

// SCRUM-27: contact / escalate / mark scam / release / add a note, each written to the audit trail
async function applyAction(req, res) {
  try {
    const id = parseInt(req.params.id);
    const { action, note } = req.body;

    const row = await caseModel.getCaseById(id);
    if (!row) {
      return res.status(404).json({ error: "Case not found" });
    }

    const plan = caseRules.planAction({ status: row.status, risk: row.risk_score || 0 }, action, note);
    if (!plan.ok) {
      return res.status(plan.status).json({ error: plan.error });
    }

    const result = await caseModel.applyAction(id, req.user.id, plan);
    if (result.conflict) {
      return res.status(409).json({ error: "Someone just updated this case. Refresh to see the latest status." });
    }

    const [updated, events] = await Promise.all([caseModel.getCaseById(id), caseModel.getCaseEvents(id)]);
    res.status(200).json({ case: caseRules.formatCase(updated), events: events.map(caseRules.formatEvent) });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error updating case" });
  }
}

// ---------- SCRUM-26: reports from the customer's own checks ----------

// The case the way the customer sees it (no staff names or internal notes)
function customerCase(row) {
  const c = caseRules.formatCase(row);
  return {
    id: c.id,
    ref: c.ref,
    status: c.status,
    statusText: caseReport.customerStatus(row.status, row.resolution),
    looksLike: c.looksLike,
    risk: c.risk,
    amount: c.amount,
    amountNote: c.amountNote,
    source: c.source,
    evidence: c.evidence,
    signals: c.signals,
    summary: c.summary,
    checkId: row.check_id || null,
    createdAt: c.createdAt,
  };
}

// POST /api/cases/from-check - report a check the customer ran. The server builds the case.
async function createCaseFromCheck(req, res) {
  try {
    const check = await checkModel.getCheckById(req.body.check_id, req.user.id);
    if (!check) return res.status(404).json({ error: "Check not found" });

    // Reporting the same check twice gives back the first case
    const existing = await caseModel.getCaseIdForCheck(check.id, req.user.id);
    if (existing) {
      return res.status(200).json({ id: existing, ref: caseRules.caseRef(existing), existing: true, message: "You already reported this. OCBC has it." });
    }

    const code = check.result.matched_type ? check.result.matched_type.code : check.result.scam_type;
    const scamName = await scamLibrary.nameFor(code);
    const data = caseReport.buildCaseFromCheck(check, { ...req.body, scamName });
    const id = await caseModel.createCase(req.user.id, data, caseRules.priorityFromRisk(data.risk_score));

    res.status(201).json({ id, ref: caseRules.caseRef(id), message: "Sent to OCBC. The triage team will review your case." });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error sending your report" });
  }
}

// GET /api/cases/mine - the customer's reports, newest first
async function listMyCases(req, res) {
  try {
    const rows = await caseModel.listCasesByReporter(req.user.id);
    res.status(200).json(rows.map(customerCase));
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error loading your reports" });
  }
}

// GET /api/cases/:id - one of the customer's reports, with what happened
async function getMyCase(req, res) {
  try {
    const id = parseInt(req.params.id);
    const row = await caseModel.getCaseForReporter(id, req.user.id);
    if (!row) return res.status(404).json({ error: "Report not found" });
    const [events, sources] = await Promise.all([caseModel.getCaseEvents(id), caseModel.getCaseTimelineSources(id)]);
    res.status(200).json({ case: customerCase(row), timeline: caseReport.customerTimeline(sources, events) });
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error loading your report" });
  }
}

module.exports = {
  createCase,
  createCaseFromCheck,
  listMyCases,
  getMyCase,
  listCases,
  getCase,
  applyAction,
};
