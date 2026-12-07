// Unit tests for the money rules shared by transfers, QR payments and reports
const { MAX_PAYMENT, isWholeCents, isValidPayment } = require("../../services/money");

describe("isWholeCents", () => {
  it("accepts dollars and cents as people type them", () => {
    [0, 1, 4.8, 20.05, 0.01, 999999.99, 30850.4].forEach((n) => expect(isWholeCents(n)).toBe(true));
  });

  it("refuses fractions of a cent", () => {
    [10.236, 0.001, 10.005, 4.809].forEach((n) => expect(isWholeCents(n)).toBe(false));
  });

  it("refuses things that aren't numbers", () => {
    [NaN, Infinity, "4.80", null, undefined].forEach((n) => expect(isWholeCents(n)).toBe(false));
  });
});

describe("isValidPayment", () => {
  it("allows more than S$0 up to the limit", () => {
    expect(isValidPayment(0.01)).toBe(true);
    expect(isValidPayment(MAX_PAYMENT)).toBe(true);
  });

  it("refuses zero, negative and over-limit payments", () => {
    expect(isValidPayment(0)).toBe(false);
    expect(isValidPayment(-5)).toBe(false);
    expect(isValidPayment(MAX_PAYMENT + 0.01)).toBe(false);
  });
});
