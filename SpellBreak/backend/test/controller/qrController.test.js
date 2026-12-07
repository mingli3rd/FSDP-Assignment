// SCRUM-49: QR payment check API. Models are mocked; the real QR rules run.
class MockInsufficientFundsError extends Error {}
jest.mock("../../models/qrModel", () => ({ createQrCheck: jest.fn(), getQrCheck: jest.fn(), setPurpose: jest.fn(), recordDecision: jest.fn(), countQrReports: jest.fn() }));
jest.mock("../../models/transferModel", () => ({
  InsufficientFundsError: MockInsufficientFundsError, hasPaidPayee: jest.fn(), countReportsForAccount: jest.fn(), createTransfer: jest.fn(), getAccount: jest.fn(), openAccount: jest.fn(),
}));
jest.mock("../../models/settingsModel", () => ({ getSettings: jest.fn() }));
jest.mock("../../models/caseModel", () => ({ createCase: jest.fn() }));

const qrModel = require("../../models/qrModel");
const transferModel = require("../../models/transferModel");
const settingsModel = require("../../models/settingsModel");
const caseModel = require("../../models/caseModel");
const qrController = require("../../controllers/qrController");

// The same synthetic QR codes as the service tests
const field = (id, value) => id + String(value.length).padStart(2, "0") + value;
const { crc16 } = require("../../services/qrCheck");
function paynowQr({ type, proxy, name, amount }) {
  let s = field("00", "01") + field("01", "12") + field("26", field("00", "SG.PAYNOW") + field("01", type === "uen" ? "2" : "0") + field("02", proxy) + field("03", "0")) +
    field("52", "0000") + field("53", "702") + (amount ? field("54", amount) : "") + field("58", "SG") + field("59", name) + field("60", "Singapore") + "6304";
  return s + crc16(s);
}
const URA_FINE = paynowQr({ type: "mobile", proxy: "+6591234567", name: "TAN AH KOW", amount: "180.00" });
const NO_AMOUNT = paynowQr({ type: "mobile", proxy: "81234567", name: "LIM SIEW LING" });

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}
const JASON = { id: 7, role: "customer" };
const ON = { extension_on: true, features: { qr: true } };
const row = (over = {}) => ({ id: 5, user_id: 7, payload: URA_FINE, amount: 180, purpose: null, verdict: "ask", verdict_code: "purpose", protection_on: true, user_action: null, created_at: "2026-12-06T09:00:00Z", payee_account: "PayNow mobile 6591234567", ...over });

beforeEach(() => {
  jest.clearAllMocks();
  settingsModel.getSettings.mockResolvedValue(ON);
  transferModel.hasPaidPayee.mockResolvedValue(false);
  transferModel.countReportsForAccount.mockResolvedValue(0);
  qrModel.countQrReports.mockResolvedValue(0);
  qrModel.createQrCheck.mockResolvedValue(5);
  qrModel.recordDecision.mockResolvedValue(true);
  transferModel.getAccount.mockResolvedValue({ balance: 7950.12 });
  transferModel.createTransfer.mockResolvedValue(88);
  caseModel.createCase.mockResolvedValue(61);
});

describe("POST /api/qr/check", () => {
  test("a new personal payee: asks what it's for, and never shows the full mobile number", async () => {
    const res = mockRes();
    await qrController.checkQr({ user: JASON, body: { payload: URA_FINE } }, res);
    const body = res.json.mock.calls[0][0];
    expect(res.status).toHaveBeenCalledWith(201);
    expect(body.verdict.verdict).toBe("ask");
    expect(body.qr.payee).toEqual({ type: "Personal account", detail: "PayNow mobile ending 4567" });
    expect(JSON.stringify(body).includes("6591234567")).toBe(false);
    expect(transferModel.countReportsForAccount).toHaveBeenCalledWith("PAYNOWMOBILE6591234567", 7);
  });

  test("a payee reported in a QR report by someone else: stop", async () => {
    qrModel.countQrReports.mockResolvedValue(1);
    const res = mockRes();
    await qrController.checkQr({ user: JASON, body: { payload: URA_FINE } }, res);
    expect(res.json.mock.calls[0][0].verdict.code).toBe("reported");
  });

  test("a website QR: stop, and nothing to look up", async () => {
    const res = mockRes();
    await qrController.checkQr({ user: JASON, body: { payload: "https://ura-fines-sg.com/pay" } }, res);
    expect(res.json.mock.calls[0][0].verdict.code).toBe("website");
    expect(transferModel.hasPaidPayee).not.toHaveBeenCalled();
  });

  test("QR protection off in settings: no warnings on a payment QR", async () => {
    settingsModel.getSettings.mockResolvedValue({ extension_on: true, features: { qr: false } });
    const res = mockRes();
    await qrController.checkQr({ user: JASON, body: { payload: URA_FINE } }, res);
    expect(res.json.mock.calls[0][0]).toMatchObject({ protectionOn: false, verdict: { verdict: "ok", code: "protection_off" } });
  });
});

describe("PUT /api/qr/:id/purpose", () => {
  test("government fine to a personal account: pause", async () => {
    qrModel.getQrCheck.mockResolvedValue(row());
    const res = mockRes();
    await qrController.setPurpose({ user: JASON, params: { id: 5 }, body: { purpose: "gov" } }, res);
    expect(res.json.mock.calls[0][0].verdict).toMatchObject({ verdict: "pause", code: "personal_for_government" });
    expect(qrModel.setPurpose).toHaveBeenCalledWith(5, 7, "gov", "pause", "personal_for_government");
  });

  test("someone else's QR check is not found", async () => {
    qrModel.getQrCheck.mockResolvedValue(null);
    const res = mockRes();
    await qrController.setPurpose({ user: JASON, params: { id: 5 }, body: { purpose: "gov" } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });
});

describe("POST /api/qr/:id/decision", () => {
  test("Pay anyway makes a real payment and is logged against the warning", async () => {
    qrModel.getQrCheck.mockResolvedValue(row({ purpose: "gov", verdict: "pause" }));
    const res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "pay" } }, res);
    expect(transferModel.createTransfer).toHaveBeenCalledWith(7, { payee_name: "TAN AH KOW", payee_account: "PayNow mobile 6591234567", amount: 180 }, "completed");
    expect(qrModel.recordDecision).toHaveBeenCalledWith(5, 7, "paid", { transferId: 88 });
    expect(res.json.mock.calls[0][0]).toMatchObject({ action: "paid", paidAnyway: true, balance: 7770.12 });
  });

  test("a QR with no amount needs the customer's amount", async () => {
    qrModel.getQrCheck.mockResolvedValue(row({ payload: NO_AMOUNT, amount: null, verdict: "ok" }));
    let res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "pay" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "pay", amount: 25 } }, res);
    expect(transferModel.createTransfer.mock.calls[0][1].amount).toBe(25);
  });

  test("Report this QR sends a real case to the triage dashboard", async () => {
    qrModel.getQrCheck.mockResolvedValue(row({ purpose: "gov", verdict: "pause" }));
    const res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "report" } }, res);
    const [reporter, data, priority] = caseModel.createCase.mock.calls[0];
    expect(reporter).toBe(7);
    expect(data).toMatchObject({ scam_type: "Impersonation", looks_like: "Fake government fine QR", risk_score: 80, amount: 180, source: "Mobile app, QR check" });
    expect(data.evidence).toContain("Customer said it was for: Government fine");
    expect(data.signals).toEqual(["QR code", "Personal account", "Purpose mismatch"]);
    expect(priority).toBe("high");
    expect(qrModel.recordDecision).toHaveBeenCalledWith(5, 7, "reported", { caseId: 61 });
    expect(res.json.mock.calls[0][0]).toMatchObject({ ref: "RC-0061" });
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
  });

  test("a website QR can't be paid", async () => {
    qrModel.getQrCheck.mockResolvedValue(row({ payload: "https://ura-fines-sg.com/pay", verdict: "stop" }));
    const res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "pay" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  test("a QR can only be decided once", async () => {
    qrModel.getQrCheck.mockResolvedValue(row({ user_action: "paid" }));
    const res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "cancel" } }, res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  test("not enough money: refused", async () => {
    transferModel.getAccount.mockResolvedValue({ balance: 50 });
    qrModel.getQrCheck.mockResolvedValue(row({ verdict: "ok" }));
    const res = mockRes();
    await qrController.decideQr({ user: JASON, params: { id: 5 }, body: { action: "pay" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
  });
});
