// SCRUM-19: extension settings saved to the customer's account. The model is mocked.
jest.mock("../../models/settingsModel", () => ({ getSettings: jest.fn(), saveSettings: jest.fn() }));

const settingsModel = require("../../models/settingsModel");
const settingsController = require("../../controllers/settingsController");

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const CURRENT = {
  extension_on: false,
  features: { pause: true, spellbreak: true, qr: true, login: true, statement: true, second_session: false },
  pause_threshold: 2,
};

beforeEach(() => {
  jest.clearAllMocks();
  settingsModel.getSettings.mockResolvedValue(CURRENT);
  settingsModel.saveSettings.mockImplementation(async (id, s) => s);
});

describe("settingsController", () => {
  test("returns the customer's settings", async () => {
    const res = mockRes();
    await settingsController.getSettings({ user: { id: 7 } }, res);
    expect(settingsModel.getSettings).toHaveBeenCalledWith(7);
    expect(res.json).toHaveBeenCalledWith(CURRENT);
  });

  test("turning the extension on keeps the other settings", async () => {
    const res = mockRes();
    await settingsController.updateSettings({ user: { id: 7 }, body: { extension_on: true } }, res);
    expect(settingsModel.saveSettings).toHaveBeenCalledWith(7, { ...CURRENT, extension_on: true });
  });

  test("changing one feature and the threshold merges into the rest", async () => {
    const res = mockRes();
    await settingsController.updateSettings({ user: { id: 7 }, body: { features: { qr: false }, pause_threshold: 3 } }, res);
    const saved = settingsModel.saveSettings.mock.calls[0][1];
    expect(saved.features).toEqual({ ...CURRENT.features, qr: false });
    expect(saved.pause_threshold).toBe(3);
    expect(saved.extension_on).toBe(false);
  });

  test("a database error gives 500", async () => {
    settingsModel.getSettings.mockRejectedValue(new Error("db down"));
    const res = mockRes();
    await settingsController.updateSettings({ user: { id: 7 }, body: { extension_on: true } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});
