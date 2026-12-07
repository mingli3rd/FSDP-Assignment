// Model tests in the BED style for the customer's extension settings
jest.mock("mssql");

const sql = require("mssql");
const settingsModel = require("../../models/settingsModel");

describe("settingsModel", () => {
  let mockRequest;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRequest = {
      input: jest.fn().mockReturnThis(),
      query: jest.fn(),
    };
    sql.connect.mockResolvedValue({ request: jest.fn().mockReturnValue(mockRequest), close: jest.fn() });
  });

  describe("getSettings", () => {
    it("returns the defaults (extension off) for a customer who hasn't saved any", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [] });

      const settings = await settingsModel.getSettings(3);

      expect(mockRequest.input).toHaveBeenCalledWith("user_id", sql.Int, 3);
      expect(settings).toEqual(settingsModel.DEFAULTS);
      expect(settings.extension_on).toBe(false);
    });

    it("gives back a copy of the defaults, so changing it can't change them for everyone", async () => {
      mockRequest.query.mockResolvedValue({ recordset: [] });

      const settings = await settingsModel.getSettings(3);
      settings.features.qr = false;

      expect(settingsModel.DEFAULTS.features.qr).toBe(true);
    });

    it("maps the database columns to the API's feature names", async () => {
      mockRequest.query.mockResolvedValueOnce({
        recordset: [
          { extension_on: 1, smart_pause: 1, payment_check: 0, qr_check: 1, login_guard: 0, statement_shield: 1, second_session: 1, pause_threshold: 3 },
        ],
      });

      const settings = await settingsModel.getSettings(3);

      expect(settings).toEqual({
        extension_on: true,
        features: { pause: true, spellbreak: false, qr: true, login: false, statement: true, second_session: true },
        pause_threshold: 3,
      });
    });

    it("throws when the query fails", async () => {
      mockRequest.query.mockRejectedValueOnce(new Error("Database Error"));
      await expect(settingsModel.getSettings(3)).rejects.toThrow("Database Error");
    });
  });

  describe("saveSettings", () => {
    it("saves every feature as a bit column with parameters", async () => {
      mockRequest.query.mockResolvedValueOnce({ rowsAffected: [1] });
      const settings = {
        extension_on: true,
        features: { pause: true, spellbreak: true, qr: false, login: true, statement: false, second_session: false },
        pause_threshold: 1,
      };

      const saved = await settingsModel.saveSettings(3, settings);

      expect(mockRequest.input).toHaveBeenCalledWith("extension_on", sql.Bit, 1);
      expect(mockRequest.input).toHaveBeenCalledWith("smart_pause", sql.Bit, 1);
      expect(mockRequest.input).toHaveBeenCalledWith("qr_check", sql.Bit, 0);
      expect(mockRequest.input).toHaveBeenCalledWith("statement_shield", sql.Bit, 0);
      expect(mockRequest.input).toHaveBeenCalledWith("pause_threshold", sql.TinyInt, 1);
      expect(mockRequest.query.mock.calls[0][0]).toContain("MERGE ExtensionSettings");
      expect(saved).toEqual(settings);
    });
  });
});
