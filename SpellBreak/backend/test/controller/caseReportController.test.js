// SCRUM-26: customers report their own checks and follow their reports. Models are mocked.
jest.mock("../../models/caseModel", () => ({
  createCase: jest.fn(),
  getCaseIdForCheck: jest.fn(),
  listCasesByReporter: jest.fn(),
  getCaseForReporter: jest.fn(),
  getCaseTimelineSources: jest.fn(),
  getCaseEvents: jest.fn(),
}));
jest.mock("../../models/checkModel", () => ({ getCheckById: jest.fn() }));
jest.mock("../../services/scamLibrary", () => ({ nameFor: jest.fn() }));

const caseModel = require("../../models/caseModel");
const checkModel = require("../../models/checkModel");
const scamLibrary = require("../../services/scamLibrary");
const caseController = require("../../controllers/caseController");

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const CHECK = {
  id: 41, media_type: "text", source: "SMS", text: "OCBC: account suspended, log in at http://x.co", created_at: "2026-11-29T14:05:00Z",
  result: { level: "likely_scam", tricks: [{ name: "Fake link", quote: "http://x.co" }], extracted: {}, scam_type: "ai_phishing_message",
    matched_type: { code: "ai_phishing_message", strength: "close" }, ai_indicators: {}, risk: { score: 88, reasons: [] } },
};
const ROW = { id: 31, status: "new", resolution: null, risk_score: 88, amount: null, amount_note: "", scam_type: "Phishing", looks_like: "AI-written scam message",
  source: "Quick Scam Check", evidence: "SpellBreak result", signals: '["Fake link"]', summary: "Scam report", check_id: 41, reporter_name: "Jason Tan", assignee_name: "Nur Aisyah", created_at: "2026-11-29T14:06:00Z" };

beforeEach(() => {
  jest.clearAllMocks();
  checkModel.getCheckById.mockResolvedValue(CHECK);
  caseModel.getCaseIdForCheck.mockResolvedValue(null);
  caseModel.createCase.mockResolvedValue(31);
  scamLibrary.nameFor.mockResolvedValue("AI-written scam message");
});

describe("caseController.createCaseFromCheck", () => {
  test("builds the case on the server from the customer's own check", async () => {
    const res = mockRes();
    // anything else the browser sends (like a risk score) is ignored by validation and the controller
    await caseController.createCaseFromCheck({ user: { id: 7 }, body: { check_id: 41, include: ["result"], note: "", amount: null, from: "website" } }, res);
    expect(checkModel.getCheckById).toHaveBeenCalledWith(41, 7);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].ref).toBe("RC-0031");
    const [reporter, data, priority] = caseModel.createCase.mock.calls[0];
    expect(reporter).toBe(7);
    expect(data.risk_score).toBe(88);
    expect(data.scam_type).toBe("Phishing");
    expect(data.looks_like).toBe("AI-written scam message");
    expect(data.check_id).toBe(41);
    expect(priority).toBe("high");
  });

  test("someone else's check (or a missing one) is not found", async () => {
    checkModel.getCheckById.mockResolvedValue(null);
    const res = mockRes();
    await caseController.createCaseFromCheck({ user: { id: 7 }, body: { check_id: 99 } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(caseModel.createCase).not.toHaveBeenCalled();
  });

  test("reporting the same check twice gives back the first case", async () => {
    caseModel.getCaseIdForCheck.mockResolvedValue(31);
    const res = mockRes();
    await caseController.createCaseFromCheck({ user: { id: 7 }, body: { check_id: 41 } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ id: 31, ref: "RC-0031", existing: true });
    expect(caseModel.createCase).not.toHaveBeenCalled();
  });

  test("a database error gives 500", async () => {
    caseModel.createCase.mockRejectedValue(new Error("db down"));
    const res = mockRes();
    await caseController.createCaseFromCheck({ user: { id: 7 }, body: { check_id: 41 } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("caseController customer views", () => {
  test("lists the customer's reports without staff names", async () => {
    caseModel.listCasesByReporter.mockResolvedValue([ROW]);
    const res = mockRes();
    await caseController.listMyCases({ user: { id: 7 } }, res);
    const list = res.json.mock.calls[0][0];
    expect(list[0]).toMatchObject({ ref: "RC-0031", statusText: "Sent to OCBC, waiting for review", checkId: 41 });
    expect(list[0].assignedTo).toBeUndefined();
    expect(list[0].customer).toBeUndefined();
  });

  test("one report with its timeline", async () => {
    caseModel.getCaseForReporter.mockResolvedValue(ROW);
    caseModel.getCaseEvents.mockResolvedValue([{ event_type: "created", details: '{"action":"report"}', created_at: "2026-11-29T14:06:00Z" }]);
    caseModel.getCaseTimelineSources.mockResolvedValue({ check_at: "2026-11-29T14:05:00Z", media_type: "text", risk_level: "high" });
    const res = mockRes();
    await caseController.getMyCase({ user: { id: 7 }, params: { id: "31" } }, res);
    expect(caseModel.getCaseForReporter).toHaveBeenCalledWith(31, 7);
    const body = res.json.mock.calls[0][0];
    expect(body.case.ref).toBe("RC-0031");
    expect(body.timeline.map((t) => t.text)).toEqual(["You checked a message with SpellBreak: Likely scam", "Report sent to the OCBC triage team"]);
  });

  test("another customer's report is not found", async () => {
    caseModel.getCaseForReporter.mockResolvedValue(null);
    const res = mockRes();
    await caseController.getMyCase({ user: { id: 8 }, params: { id: "31" } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });
});
