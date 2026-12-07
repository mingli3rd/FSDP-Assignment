// Unit tests for the public scam library (SCRUM-28)
jest.mock("../../models/scamTypeModel");

const scamTypeController = require("../../controllers/scamTypeController");
const scamTypeModel = require("../../models/scamTypeModel");

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("scamTypeController.getScamTypes", () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns each type without the server-only matching words", async () => {
    scamTypeModel.getAllScamTypes.mockResolvedValue([
      {
        code: "voice_clone",
        name: "Voice clone call",
        explanation: "A cloned voice of someone you know asks for money.",
        channels: ["Phone call", "Voice note"],
        who_words: ["boss", "son"],
        usual_tricks: [{ name: "Urgency", words: ["now"] }, { name: "Secrecy", words: ["don't tell"] }],
      },
    ]);
    const res = mockRes();

    await scamTypeController.getScamTypes({}, res);

    expect(res.json).toHaveBeenCalledWith([
      {
        code: "voice_clone",
        name: "Voice clone call",
        explanation: "A cloned voice of someone you know asks for money.",
        channels: ["Phone call", "Voice note"],
        usual_tricks: ["Urgency", "Secrecy"],
      },
    ]);
    const sent = res.json.mock.calls[0][0][0];
    expect(sent.who_words).toBeUndefined();
  });

  it("returns 500 when the library can't be loaded", async () => {
    scamTypeModel.getAllScamTypes.mockRejectedValue(new Error("db down"));
    const res = mockRes();

    await scamTypeController.getScamTypes({}, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Couldn't load the scam library." });
  });
});
