const Joi = require("joi");
const { MAX_PAYMENT, wholeCents, CENTS_MESSAGE } = require("../services/money");

// SCRUM-49: QR payment check

// POST /api/qr/check - what the scanned QR says
const qrSchema = Joi.object({
  payload: Joi.string().trim().min(1).max(1000).required().messages({
    "any.required": "Scan a QR code first",
    "string.empty": "Scan a QR code first",
    "string.max": "This QR code has too much in it to be a payment QR",
  }),
});

// PUT /api/qr/:id/purpose - "What are you paying for?"
const purposeSchema = Joi.object({
  purpose: Joi.string().valid("gov", "charity", "shop", "person").required().messages({
    "any.only": "Choose what you're paying for",
    "any.required": "Choose what you're paying for",
  }),
});

// POST /api/qr/:id/decision - Pay, Cancel or Report this QR
const decisionSchema = Joi.object({
  action: Joi.string().valid("pay", "cancel", "report").required().messages({
    "any.only": "action must be pay, cancel or report",
    "any.required": "action is required",
  }),
  // only needed when the QR has no fixed amount
  amount: Joi.number().greater(0).max(MAX_PAYMENT).custom(wholeCents).messages({
    "number.base": "Amount must be a number",
    "number.greater": "Amount must be more than S$0",
    "number.max": "Amount is too large for this demo (max S$1,000,000)",
    "number.cents": CENTS_MESSAGE,
  }),
});

const idSchema = Joi.number().integer().positive().required();

function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, { abortEarly: false });
    if (error) {
      const errorMessage = error.details.map((detail) => detail.message).join(", ");
      return res.status(400).json({ error: errorMessage });
    }
    req.body = value;
    next();
  };
}

function validateQrId(req, res, next) {
  const { error, value } = idSchema.validate(req.params.id);
  if (error) return res.status(400).json({ error: "QR check id must be a positive number" });
  req.params.id = value;
  next();
}

module.exports = {
  validateQr: validate(qrSchema),
  validatePurpose: validate(purposeSchema),
  validateQrDecision: validate(decisionSchema),
  validateQrId,
};
