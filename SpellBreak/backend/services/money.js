// Money amounts: the same rules for every way money moves (transfers, QR payments, reports).
const MAX_PAYMENT = 1000000; // the demo bank's limit for one payment (S$1,000,000)

// True when the amount is in whole cents, e.g. 4.8 or 20.05, but not 10.236.
// Amounts come from what people type (not from sums), so rounding to 2 places must give the same number.
function isWholeCents(amount) {
  return typeof amount === "number" && Number.isFinite(amount) && Number(amount.toFixed(2)) === amount;
}

// A payment the bank will make: more than S$0, at most the limit, in whole cents
function isValidPayment(amount) {
  return isWholeCents(amount) && amount > 0 && amount <= MAX_PAYMENT;
}

// For Joi: Joi.number().custom(wholeCents) with a "number.cents" message
function wholeCents(value, helpers) {
  return isWholeCents(value) ? value : helpers.error("number.cents");
}

const CENTS_MESSAGE = "Amount can only have up to 2 decimal places (whole cents)";

module.exports = { MAX_PAYMENT, isWholeCents, isValidPayment, wholeCents, CENTS_MESSAGE };
