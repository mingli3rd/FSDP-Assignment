// Model tests in the BED style for the scam library (SCRUM-28)
jest.mock("mssql");

const sql = require("mssql");
const scamTypeModel = require("../../models/scamTypeModel");

describe("scamTypeModel.getAllScamTypes", () => {
  let mockRequest;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRequest = { input: jest.fn().mockReturnThis(), query: jest.fn() };
    sql.connect.mockResolvedValue({ request: jest.fn().mockReturnValue(mockRequest), close: jest.fn() });
  });

  it("splits the channels and reads the JSON columns", async () => {
    mockRequest.query.mockResolvedValueOnce({
      recordset: [
        {
          code: "voice_clone",
          name: "Voice clone call",
          explanation: "A cloned voice asks for money.",
          channels: "Phone call, Voice note, ",
          who_words: '["boss","son"]',
          usual_tricks: '[{"name":"Urgency","words":["now"]}]',
        },
      ],
    });

    const types = await scamTypeModel.getAllScamTypes();

    expect(types).toEqual([
      {
        code: "voice_clone",
        name: "Voice clone call",
        explanation: "A cloned voice asks for money.",
        channels: ["Phone call", "Voice note"],
        who_words: ["boss", "son"],
        usual_tricks: [{ name: "Urgency", words: ["now"] }],
      },
    ]);
    expect(mockRequest.query.mock.calls[0][0]).toContain("ORDER BY sort_order");
  });

  it("throws when the query fails", async () => {
    mockRequest.query.mockRejectedValueOnce(new Error("Database Error"));
    await expect(scamTypeModel.getAllScamTypes()).rejects.toThrow("Database Error");
  });
});
