// Model tests in the BED style for QR payment checks (SCRUM-49)
jest.mock("mssql");

const sql = require("mssql");
const qrModel = require("../../models/qrModel");

describe("qrModel", () => {
  let mockRequest;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRequest = {
      input: jest.fn().mockReturnThis(),
      query: jest.fn(),
    };
    sql.connect.mockResolvedValue({ request: jest.fn().mockReturnValue(mockRequest), close: jest.fn() });
  });

  describe("createQrCheck", () => {
    it("saves the check and returns its id", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ id: 31 }] });

      const id = await qrModel.createQrCheck(3, {
        payload: "000201...",
        qr_kind: "paynow",
        payee_type: "mobile",
        payee_account: "PayNow mobile 6591234567",
        payee_name: "TAN AH KOW",
        amount: 180,
        verdict: "ask",
        verdict_code: "purpose",
        protection_on: true,
      });

      expect(id).toBe(31);
      expect(mockRequest.input).toHaveBeenCalledWith("user_id", sql.Int, 3);
      expect(mockRequest.input).toHaveBeenCalledWith("protection_on", sql.Bit, 1);
      const names = mockRequest.input.mock.calls.map((c) => c[0]);
      expect(names).toEqual(expect.arrayContaining(["payload", "payee_account", "amount", "verdict", "verdict_code"]));
    });

    it("saves blanks as NULL for a QR that isn't a payment", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ id: 32 }] });

      await qrModel.createQrCheck(3, { payload: "https://x.test", qr_kind: "website", verdict: "stop", verdict_code: "website", protection_on: false });

      const value = (name) => mockRequest.input.mock.calls.find((c) => c[0] === name)[2];
      expect(value("payee_account")).toBeNull();
      expect(value("amount")).toBeNull();
      expect(value("protection_on")).toBe(0);
    });
  });

  describe("getQrCheck", () => {
    it("only looks up the customer's own check, and turns amount and protection_on into JS types", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ id: 31, user_id: 3, amount: "180.00", protection_on: 1 }] });

      const row = await qrModel.getQrCheck(31, 3);

      expect(mockRequest.input).toHaveBeenCalledWith("id", sql.Int, 31);
      expect(mockRequest.input).toHaveBeenCalledWith("user_id", sql.Int, 3);
      expect(mockRequest.query.mock.calls[0][0]).toContain("user_id = @user_id");
      expect(row.amount).toBe(180);
      expect(row.protection_on).toBe(true);
    });

    it("keeps a NULL amount as null and returns null when not found", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ id: 31, amount: null, protection_on: 0 }] });
      expect((await qrModel.getQrCheck(31, 3)).amount).toBeNull();

      mockRequest.query.mockResolvedValueOnce({ recordset: [] });
      expect(await qrModel.getQrCheck(99, 3)).toBeNull();
    });
  });

  describe("setPurpose and recordDecision", () => {
    it("only change a check nobody has decided on yet", async () => {
      mockRequest.query.mockResolvedValue({ rowsAffected: [1] });

      expect(await qrModel.setPurpose(31, 3, "gov", "pause", "personal_for_government")).toBe(true);
      expect(await qrModel.recordDecision(31, 3, "paid", { transferId: 77 })).toBe(true);

      mockRequest.query.mock.calls.forEach((c) => expect(c[0]).toContain("user_action IS NULL"));
      expect(mockRequest.input).toHaveBeenCalledWith("transfer_id", sql.Int, 77);
      expect(mockRequest.input).toHaveBeenCalledWith("case_id", sql.Int, null);
    });

    it("return false when the check was already decided", async () => {
      mockRequest.query.mockResolvedValue({ rowsAffected: [0] });

      expect(await qrModel.setPurpose(31, 3, "gov", "pause", "x")).toBe(false);
      expect(await qrModel.recordDecision(31, 3, "cancelled")).toBe(false);
    });
  });

  describe("countQrReports", () => {
    it("counts other customers' reports and leaves out cases staff released", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ reports: 2 }] });

      const n = await qrModel.countQrReports("PAYNOWMOBILE6591234567", 3);

      expect(n).toBe(2);
      const query = mockRequest.query.mock.calls[0][0];
      expect(query).toContain("q.user_id <> @user_id");
      expect(query).toContain("'released'");
    });

    it("throws when the query fails", async () => {
      mockRequest.query.mockRejectedValueOnce(new Error("Database Error"));
      await expect(qrModel.countQrReports("X", 3)).rejects.toThrow("Database Error");
    });
  });
});
