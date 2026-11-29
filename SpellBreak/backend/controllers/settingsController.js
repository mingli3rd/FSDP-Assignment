const settingsModel = require("../models/settingsModel");

// SCRUM-19: the customer's SpellBreak extension settings, shared by the mobile app and the platform

// GET /api/settings
async function getSettings(req, res) {
  try {
    res.json(await settingsModel.getSettings(req.user.id));
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't load your settings." });
  }
}

// PUT /api/settings - changes only what was sent
async function updateSettings(req, res) {
  try {
    const current = await settingsModel.getSettings(req.user.id);
    const next = {
      extension_on: req.body.extension_on ?? current.extension_on,
      features: { ...current.features, ...(req.body.features || {}) },
      pause_threshold: req.body.pause_threshold ?? current.pause_threshold,
    };
    res.json(await settingsModel.saveSettings(req.user.id, next));
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Couldn't save your settings." });
  }
}

module.exports = {
  getSettings,
  updateSettings,
};
