// SCRUM-19: Smart Pause transfers. The model is mocked, so no database is needed.
// The real Smart Pause check (services/smartPause.js) runs on the mocked history.
class MockInsufficientFundsError extends Error {}

jest.mock("../../models/transferModel", () => ({
  InsufficientFundsError: MockInsufficientFundsError,
  getAccount: jest.fn(),
  openAccount: jest.fn(),
  getSavedPayees: jest.fn(),
  savePayee: jest.fn(),
  getTransferHistory: jest.fn(),
  getRecentTransfers: jest.fn(),
  countReportsForAccount: jest.fn(),
  createTransfer: jest.fn(),
  getTransferForUser: jest.fn(),
  recordPauseDecision: jest.fn(),
}));

jest.mock("../../models/settingsModel", () => ({ getSettings: jest.fn() }));

const transferModel = require("../../models/transferModel");
const settingsModel = require("../../models/settingsModel");
const transferController = require("../../controllers/transferController");

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const daysAgo = (d) => new Date(Date.now() - d * 86400000);
const MUM = { id: 1, payee_name: "Mum", payee_account: "120-45678-9", added_at: daysAgo(400) };
// Jason's everyday transfers over the last 6 months
const HISTORY = [
  ...[2, 32, 63, 93, 124, 154].map((d) => ({ payee_name: "Mum", payee_account: "120-45678-9", amount: 500, created_at: daysAgo(d) })),
  ...[6, 41, 82].map((d) => ({ payee_name: "Sis", payee_account: "601-223344-001", amount: 80, created_at: daysAgo(d) })),
  { payee_name: "Landlord", payee_account: "380-111222-3", amount: 900, created_at: daysAgo(60) },
];
const JASON = { id: 7, role: "customer" };
const SETTINGS_ON = { extension_on: true, features: { pause: true, spellbreak: true }, pause_threshold: 2 };

beforeEach(() => {
  jest.clearAllMocks();
  transferModel.getAccount.mockResolvedValue({ user_id: 7, account_name: "360 Account", balance: 30850.4 });
  transferModel.getTransferHistory.mockResolvedValue(HISTORY);
  transferModel.getSavedPayees.mockResolvedValue([MUM]);
  transferModel.countReportsForAccount.mockResolvedValue(0);
  transferModel.createTransfer.mockResolvedValue(55);
  transferModel.savePayee.mockResolvedValue({ id: 9 });
  settingsModel.getSettings.mockResolvedValue(SETTINGS_ON);
});

describe("transferController.createTransfer", () => {
  test("Jason sending S$20,000 to a new account is paused with the reasons", async () => {
    const req = { user: JASON, body: { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);

    expect(res.status).toHaveBeenCalledWith(201);
    const body = res.json.mock.calls[0][0];
    expect(body.transfer.status).toBe("paused");
    expect(body.transfer.payee_account).toBe("••• 3456"); // never the full number
    expect(body.smart_pause.pause).toBe(true);
    expect(body.smart_pause.reasons.length).toBe(3);
    expect(body.balance).toBe(30850.4); // nothing taken out yet
    expect(transferModel.savePayee).toHaveBeenCalledWith(7, "Lee Wei Ming", "027-912345-6");
    expect(transferModel.createTransfer).toHaveBeenCalledWith(7, { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000 }, "paused", body.smart_pause.reasons);
  });

  test("the usual payment to Mum goes straight through", async () => {
    const req = { user: JASON, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 500 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);

    const body = res.json.mock.calls[0][0];
    expect(body.transfer.status).toBe("completed");
    expect(body.smart_pause.signals.length).toBe(0);
    expect(body.balance).toBe(30350.4);
    expect(transferModel.savePayee).not.toHaveBeenCalled(); // already a saved payee
  });

  test("with the extension turned off in settings, the check runs but nothing is paused", async () => {
    settingsModel.getSettings.mockResolvedValue({ ...SETTINGS_ON, extension_on: false });
    const req = { user: JASON, body: { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);
    const body = res.json.mock.calls[0][0];
    expect(body.transfer.status).toBe("completed");
    expect(body.smart_pause.pause).toBe(true);
    expect(body.smart_pause.enabled).toBe(false);
  });

  test("a customer who chose 3 signals isn't paused for 2", async () => {
    settingsModel.getSettings.mockResolvedValue({ ...SETTINGS_ON, pause_threshold: 3 });
    // new payee + more than usual, but only 5% of the balance: 2 signals
    const req = { user: JASON, body: { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 1500 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);
    const body = res.json.mock.calls[0][0];
    expect(body.smart_pause.signals.length).toBe(2);
    expect(body.transfer.status).toBe("completed");
  });

  test("a payee reported by another customer is paused on its own", async () => {
    transferModel.countReportsForAccount.mockResolvedValue(1);
    const req = { user: JASON, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 500 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);
    expect(res.json.mock.calls[0][0].transfer.status).toBe("paused");
    expect(transferModel.countReportsForAccount).toHaveBeenCalledWith("120456789", 7);
  });

  test("more than the balance is refused", async () => {
    const req = { user: JASON, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 40000 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
  });

  test("a customer with no account yet gets one opened, then the transfer goes ahead", async () => {
    const fresh = { user_id: 8, account_name: "360 Account", balance: 10000 };
    transferModel.getAccount.mockResolvedValueOnce(null).mockResolvedValue(fresh);
    transferModel.getTransferHistory.mockResolvedValue([]);
    transferModel.getSavedPayees.mockResolvedValue([]);
    const req = { user: { id: 8, role: "customer" }, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 50 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);
    expect(transferModel.openAccount).toHaveBeenCalledWith(8, transferController.OPENING_BALANCE);
    expect(res.status).toHaveBeenCalledWith(201);
    // a new payee but a small amount: one signal, so no pause
    expect(res.json.mock.calls[0][0].transfer.status).toBe("completed");
  });

  test("a database error gives 500", async () => {
    transferModel.getTransferHistory.mockRejectedValue(new Error("db down"));
    const req = { user: JASON, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 50 } };
    const res = mockRes();
    await transferController.createTransfer(req, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe("transferController.decideTransfer", () => {
  const paused = { id: 55, user_id: 7, payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000, status: "paused" };

  test("'I know what I'm doing' completes the transfer", async () => {
    transferModel.getTransferForUser.mockResolvedValue(paused);
    transferModel.recordPauseDecision.mockResolvedValue(true);
    const res = mockRes();
    await transferController.decideTransfer({ user: JASON, params: { id: 55 }, body: { action: "proceeded" } }, res);
    expect(transferModel.recordPauseDecision).toHaveBeenCalledWith(55, 7, "proceeded", "completed", true, {});
    expect(res.json.mock.calls[0][0].transfer.status).toBe("completed");
  });

  test("verify first keeps it paused and unresolved", async () => {
    transferModel.getTransferForUser.mockResolvedValue(paused);
    transferModel.recordPauseDecision.mockResolvedValue(true);
    const res = mockRes();
    await transferController.decideTransfer({ user: JASON, params: { id: 55 }, body: { action: "verified" } }, res);
    expect(transferModel.recordPauseDecision).toHaveBeenCalledWith(55, 7, "verified", "paused", false, {});
  });

  test("reporting cancels the transfer and links the customer's case and check to it", async () => {
    transferModel.getTransferForUser.mockResolvedValue(paused);
    transferModel.recordPauseDecision.mockResolvedValue(true);
    const res = mockRes();
    await transferController.decideTransfer({ user: JASON, params: { id: 55 }, body: { action: "reported", case_id: 31, check_id: 12 } }, res);
    expect(transferModel.recordPauseDecision).toHaveBeenCalledWith(55, 7, "reported", "cancelled", true, { caseId: 31, checkId: 12 });
  });

  test("someone else's transfer is not found", async () => {
    transferModel.getTransferForUser.mockResolvedValue(null);
    const res = mockRes();
    await transferController.decideTransfer({ user: JASON, params: { id: 99 }, body: { action: "proceeded" } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  test("a transfer that already went through can't be decided again", async () => {
    transferModel.getTransferForUser.mockResolvedValue({ ...paused, status: "completed" });
    const res = mockRes();
    await transferController.decideTransfer({ user: JASON, params: { id: 55 }, body: { action: "cancelled" } }, res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(transferModel.recordPauseDecision).not.toHaveBeenCalled();
  });

  test("not enough money when going ahead gives 400", async () => {
    transferModel.getTransferForUser.mockResolvedValue(paused);
    transferModel.recordPauseDecision.mockRejectedValue(new MockInsufficientFundsError());
    const res = mockRes();
    await transferController.decideTransfer({ user: JASON, params: { id: 55 }, body: { action: "proceeded" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("transferController.getAccount", () => {
  test("opens an account for a customer who has none", async () => {
    transferModel.getAccount.mockResolvedValueOnce(null).mockResolvedValue({ user_id: 8, account_name: "360 Account", balance: 10000 });
    transferModel.getSavedPayees.mockResolvedValue([]);
    transferModel.getRecentTransfers.mockResolvedValue([]);
    const res = mockRes();
    await transferController.getAccount({ user: { id: 8 } }, res);
    expect(transferModel.openAccount).toHaveBeenCalledWith(8, 10000);
    expect(res.json.mock.calls[0][0].balance).toBe(10000);
  });

  test("returns the balance, payees and recent transfers with masked numbers", async () => {
    transferModel.getRecentTransfers.mockResolvedValue([{ id: 3, payee_name: "Mum", payee_account: "120-45678-9", amount: 500, status: "completed" }]);
    const res = mockRes();
    await transferController.getAccount({ user: JASON }, res);
    const body = res.json.mock.calls[0][0];
    expect(body.balance).toBe(30850.4);
    expect(body.payees[0].masked).toBe("••• 6789");
    expect(body.recent[0].payee_account).toBe("••• 6789");
  });

  test("the Smart Pause check alone saves nothing", async () => {
    const res = mockRes();
    await transferController.checkTransfer({ user: JASON, body: { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000 } }, res);
    expect(res.json.mock.calls[0][0].smart_pause.pause).toBe(true);
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
    expect(transferModel.savePayee).not.toHaveBeenCalled();
  });
});
