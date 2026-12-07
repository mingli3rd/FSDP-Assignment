const Joi = require("joi");
const { MAX_PAYMENT, wholeCents, CENTS_MESSAGE } = require("../services/money");

// SCRUM-19: Smart Pause transfers (simulated bank, fake account numbers only)

// POST /api/transfers and POST /api/transfers/check
const transferSchema = Joi.object({
  payee_name: Joi.string().trim().min(1).max(100).required().messages({
    "any.required": "Payee name is required",
    "string.empty": "Payee name is required",
    "string.max": "Payee name must be under 100 characters",
  }),
  payee_account: Joi.string()
    .trim()
    .min(4)
    .max(40)
    .pattern(/^[0-9\s-]+$/)
    .required()
    .messages({
      "any.required": "Payee account number is required",
      "string.empty": "Payee account number is required",
      "string.min": "Payee account number is too short",
      "string.pattern.base": "Payee account number can only have numbers, spaces and dashes",
    }),
  amount: Joi.number().greater(0).max(MAX_PAYMENT).custom(wholeCents).required().messages({
    "number.base": "Amount must be a number",
    "number.greater": "Amount must be more than S$0",
    "number.cents": CENTS_MESSAGE,
    "number.max": "Amount is too large for this demo (max S$1,000,000)",
    "any.required": "Amount is required",
  }),
});

// POST /api/transfers/:id/decision - what the customer did on the Smart Pause screen
const decisionSchema = Joi.object({
  action: Joi.string().valid("proceeded", "cancelled", "verified", "reported").required().messages({
    "any.only": "action must be proceeded, cancelled, verified or reported",
    "any.required": "action is required",
  }),
  // When reported: the customer's case (POST /api/cases) and the check behind it, to link to this transfer
  case_id: Joi.number().integer().positive().when("action", { is: "reported", otherwise: Joi.forbidden() }),
  check_id: Joi.number().integer().positive().when("action", { is: "reported", otherwise: Joi.forbidden() }),
});

const idSchema = Joi.number().integer().positive().required();

function validateTransfer(req, res, next) {
  const { error, value } = transferSchema.validate(req.body, { abortEarly: false });
  if (error) {
    const errorMessage = error.details.map((detail) => detail.message).join(", ");
    return res.status(400).json({ error: errorMessage });
  }
  req.body = value;
  next();
}

function validateDecision(req, res, next) {
  const { error, value } = decisionSchema.validate(req.body, { abortEarly: false });
  if (error) {
    const errorMessage = error.details.map((detail) => detail.message).join(", ");
    return res.status(400).json({ error: errorMessage });
  }
  req.body = value;
  next();
}

function validateTransferId(req, res, next) {
  const { error, value } = idSchema.validate(req.params.id);
  if (error) return res.status(400).json({ error: "Transfer id must be a positive number" });
  req.params.id = value;
  next();
}

module.exports = {
  validateTransfer,
  validateDecision,
  validateTransferId,
};
