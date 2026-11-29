const scamTypeModel = require("../models/scamTypeModel");

// GET /api/scam-types - the known AI-scam library (SCRUM-28). Public: it holds no personal data.
async function getScamTypes(req, res) {
  try {
    const types = await scamTypeModel.getAllScamTypes();
    // The matching words are only used on the server, so they aren't sent
    res.json(
      types.map((t) => ({
        code: t.code,
        name: t.name,
        explanation: t.explanation,
        channels: t.channels,
        usual_tricks: t.usual_tricks.map((x) => x.name),
      }))
    );
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't load the scam library." });
  }
}

module.exports = {
  getScamTypes,
};
