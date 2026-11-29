const Joi = require("joi");

// PUT /api/settings - any part of the extension settings (the rest stays as it was)
const settingsSchema = Joi.object({
  extension_on: Joi.boolean(),
  features: Joi.object({
    pause: Joi.boolean(),
    spellbreak: Joi.boolean(),
    qr: Joi.boolean(),
    login: Joi.boolean(),
    statement: Joi.boolean(),
    second_session: Joi.boolean(),
  }),
  pause_threshold: Joi.number().integer().min(1).max(3).messages({
    "number.min": "Smart Pause can step in at 1, 2 or 3 signals",
    "number.max": "Smart Pause can step in at 1, 2 or 3 signals",
  }),
})
  .min(1)
  .messages({ "object.min": "Send at least one setting to change" });

function validateSettings(req, res, next) {
  const { error, value } = settingsSchema.validate(req.body, { abortEarly: false });
  if (error) {
    const errorMessage = error.details.map((detail) => detail.message).join(", ");
    return res.status(400).json({ error: errorMessage });
  }
  req.body = value;
  next();
}

module.exports = {
  validateSettings,
};
