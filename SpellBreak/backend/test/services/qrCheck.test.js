// SCRUM-49: reading payment QRs and the QR payment rules (from the QR flow diagram).
const { crc16, parseQr, payeeAccount, describePayee, assessQr } = require("../../services/qrCheck");

// Builds a PayNow QR the way bank apps do (synthetic payees only)
const field = (id, value) => id + String(value.length).padStart(2, "0") + value;
function paynowQr({ type, proxy, name, amount, editable = false, reference }) {
  let s = field("00", "01") + field("01", "12") +
    field("26", field("00", "SG.PAYNOW") + field("01", type === "uen" ? "2" : "0") + field("02", proxy) + field("03", editable ? "1" : "0")) +
    field("52", "0000") + field("53", "702") + (amount ? field("54", amount) : "") + field("58", "SG") + field("59", name) + field("60", "Singapore") +
    (reference ? field("62", field("01", reference)) : "") + "6304";
  return s + crc16(s);
}
const URA_FINE = paynowQr({ type: "mobile", proxy: "+6591234567", name: "TAN AH KOW", amount: "180.00", reference: "URA-PARKING-1182" });
const KOPI = paynowQr({ type: "uen", proxy: "201912345K", name: "KOPI CORNER PTE LTD", amount: "4.80" });

describe("reading the QR", () => {
  test("the checksum matches the standard (CRC-16/CCITT-FALSE)", () => {
    expect(crc16("123456789")).toBe("29B1");
  });

  test("a PayNow QR to a mobile number is a personal account", () => {
    const qr = parseQr(URA_FINE);
    expect(qr).toMatchObject({ kind: "paynow", payeeType: "mobile", proxy: "6591234567", name: "TAN AH KOW", amount: 180, reference: "URA-PARKING-1182", editable: false });
    expect(payeeAccount(qr)).toBe("PayNow mobile 6591234567");
    expect(describePayee(qr)).toEqual({ type: "Personal account", detail: "PayNow mobile ending 4567" });
  });

  test("a PayNow QR to a UEN is a registered business", () => {
    const qr = parseQr(KOPI);
    expect(qr).toMatchObject({ kind: "paynow", payeeType: "uen", proxy: "201912345K", amount: 4.8 });
    expect(payeeAccount(qr)).toBe("PayNow UEN 201912345K");
  });

  test("a QR with no amount lets the customer type one", () => {
    const qr = parseQr(paynowQr({ type: "mobile", proxy: "81234567", name: "LIM SIEW LING", editable: true }));
    expect(qr.amount).toBe(null);
    expect(qr.proxy).toBe("6581234567"); // 8 digits get the Singapore 65 in front
  });

  test("a changed QR (even one character) fails the checksum", () => {
    const changed = URA_FINE.replace("TAN AH KOW", "TAN AH KOX");
    expect(parseQr(changed)).toEqual({ kind: "invalid", reason: "checksum" });
  });

  test("websites and plain text are not payments", () => {
    expect(parseQr("https://ura-fines-sg.com/pay")).toEqual({ kind: "website", url: "https://ura-fines-sg.com/pay" });
    expect(parseQr("ura-fines.sg/pay").kind).toBe("website");
    expect(parseQr("Table 12").kind).toBe("text");
  });
});

describe("the QR rules", () => {
  const ura = parseQr(URA_FINE);
  const kopi = parseQr(KOPI);

  test("a website QR: stop", () => {
    const v = assessQr(parseQr("https://ura-fines-sg.com/pay"));
    expect(v).toMatchObject({ verdict: "stop", code: "website", title: "This QR opens a website, not a payment" });
  });

  test("a changed QR: stop", () => {
    expect(assessQr({ kind: "invalid", reason: "checksum" }).verdict).toBe("stop");
  });

  test("a payee reported by other customers: stop, before anything else", () => {
    const v = assessQr(ura, { reports: 2, paidBefore: true, purpose: "person" });
    expect(v).toMatchObject({ verdict: "stop", code: "reported", title: "This payee has been reported as a scam" });
  });

  test("paid this payee before: pay normally, no question", () => {
    expect(assessQr(ura, { paidBefore: true }).verdict).toBe("ok");
  });

  test("otherwise it asks what you're paying for", () => {
    expect(assessQr(ura, {}).verdict).toBe("ask");
  });

  test("government fine + personal account: pause, with the ticket's wording", () => {
    const v = assessQr(ura, { purpose: "gov" });
    expect(v.verdict).toBe("pause");
    expect(v.detail).toBe("You said this is a government fine, but this QR pays a personal account. Government fines are never paid to individuals.");
  });

  test("charity + personal account: pause", () => {
    expect(assessQr(ura, { purpose: "charity" })).toMatchObject({ verdict: "pause", code: "personal_for_charity" });
  });

  test("shop + personal account: gentle check", () => {
    expect(assessQr(ura, { purpose: "shop" })).toMatchObject({ verdict: "gentle", title: "This pays a person, not a registered business" });
  });

  test("a registered business, or a person paying a person: pay normally", () => {
    expect(assessQr(kopi, { purpose: "gov" }).verdict).toBe("ok");
    expect(assessQr(kopi, { purpose: "shop" }).verdict).toBe("ok");
    expect(assessQr(ura, { purpose: "person" }).verdict).toBe("ok");
  });
});

module.exports = { paynowQr, URA_FINE, KOPI };
