const Joi = require("joi");
const { wholeCents, CENTS_MESSAGE } = require("../services/money");

// Optional: the payment the customer is about to make (SCRUM-56 payee match). Shared by both checks.
const paymentFields = {
  payee_name: Joi.string().trim().max(100).allow("").optional().messages({
    "string.max": "Payee name must be under 100 characters.",
  }),
  payee_account: Joi.string()
    .trim()
    .max(40)
    .pattern(/^[0-9+\s()-]*$/)
    .allow("")
    .optional()
    .messages({ "string.pattern.base": "Payee account or phone can only have numbers, spaces and dashes." }),
  amount: Joi.number().min(0).max(10000000).custom(wholeCents).allow("").optional().messages({
    "number.base": "Amount must be a number.",
    "number.cents": CENTS_MESSAGE + ".",
  }),
};

// POST /api/checks (multipart form, so multer runs first and fills req.body)
const checkSchema = Joi.object({
  mode: Joi.string().valid("text", "image").required().messages({
    "any.only": "mode must be 'text' or 'image'",
    "any.required": "mode is required",
  }),
  source: Joi.string().max(30).allow("").optional(),
  text: Joi.when("mode", {
    is: "text",
    then: Joi.string().trim().min(3).max(5000).required().messages({
      "string.min": "Paste a bit more of the message (at least 3 characters).",
      "string.max": "Message must be under 5000 characters.",
      "any.required": "Paste the message or link to check.",
      "string.empty": "Paste the message or link to check.",
    }),
    otherwise: Joi.string().max(1000).allow("").optional(), // optional note with an image
  }),
  ...paymentFields,
});

// POST /api/checks/media (SCRUM-35): a video call or voice note, plus the same optional fields
const mediaSchema = Joi.object({
  source: Joi.string().max(30).allow("").optional(),
  note: Joi.string().max(1000).allow("").optional().messages({ "string.max": "Keep the note under 1000 characters." }),
  ...paymentFields,
});

function validateMediaCheck(req, res, next) {
  const { error } = mediaSchema.validate(req.body, { abortEarly: false });
  if (error) {
    return res.status(400).json({ error: error.details.map((d) => d.message).join(", ") });
  }
  if (!req.file) {
    return res.status(400).json({ error: "Choose a video or voice note to check." });
  }
  next();
}

function validateCheck(req, res, next) {
  const { error } = checkSchema.validate(req.body, { abortEarly: false });
  if (error) {
    const errorMessage = error.details.map((d) => d.message).join(", ");
    return res.status(400).json({ error: errorMessage });
  }
  if (req.body.mode === "image" && !req.file) {
    return res.status(400).json({ error: "Choose a screenshot or QR code to check." });
  }
  next();
}

module.exports = {
  validateCheck,
  validateMediaCheck,
};
