// SCRUM-49: QR payment check. What the customer says they're paying for vs who the QR really pays.
// Pure functions only (no database, no Express), so every rule is easy to test.
//
// Singapore payment QRs (PayNow, SGQR) use the EMVCo format: a list of fields written as
// 2-digit id + 2-digit length + value. PayNow sits in one of the fields 26-51, and says whether the
// money goes to a registered business (UEN) or a person (mobile number). The last field is a checksum,
// so a QR that has been edited or damaged can be spotted.
//
// The rules (from the QR flow diagram), in order:
//   QR opens a website, not a payment              -> stop
//   QR has been changed or is damaged              -> stop
//   Payee reported by other customers              -> stop
//   Paid this payee before                         -> pay normally
//   Otherwise ask "What are you paying for?":
//     Government fine or charity + personal account -> pause
//     Shop or merchant + personal account          -> gentle check
//     A registered business (UEN), or a person + personal account -> pay normally

const PURPOSES = {
  gov: { label: "Government fine", said: "a government fine" },
  charity: { label: "Charity", said: "a donation to a charity" },
  shop: { label: "Shop or merchant", said: "a shop or merchant" },
  person: { label: "A person", said: "a person" },
};

// ---------- Reading the QR ----------

// CRC-16/CCITT-FALSE, the checksum EMVCo QR codes end with (field 63)
function crc16(text) {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i += 1) {
    crc ^= text.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// "000201" + "5802SG" ... -> { "00": "01", "58": "SG", ... } (null if it isn't valid TLV)
function readFields(text) {
  const fields = {};
  let i = 0;
  while (i < text.length) {
    const id = text.slice(i, i + 2);
    const len = Number(text.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(text.slice(i + 2, i + 4)) || i + 4 + len > text.length) return null;
    fields[id] = text.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return fields;
}

const looksLikeWebsite = (text) => /^(https?:\/\/|www\.)\S+$/i.test(text.trim()) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text.trim());

// Singapore mobile numbers in one form: 65 + 8 digits
function normaliseMobile(value) {
  const digits = String(value).replace(/\D/g, "");
  return digits.length === 8 ? `65${digits}` : digits;
}

/**
 * Works out what a QR code is.
 * @returns one of
 *   { kind: "website", url }
 *   { kind: "paynow", payeeType: "uen" | "mobile", proxy, name, amount, editable, reference, expiry }
 *   { kind: "invalid", reason }          a payment QR whose checksum is wrong (changed or damaged)
 *   { kind: "other_payment" }            a payment QR SpellBreak can't read the payee of
 *   { kind: "text" }                     not a payment or a website
 */
function parseQr(raw) {
  const text = String(raw || "").trim();
  if (!text) return { kind: "text" };
  if (looksLikeWebsite(text)) return { kind: "website", url: text };
  if (!text.startsWith("000201")) return { kind: "text" };

  // The checksum covers everything up to and including "6304"
  const crcAt = text.lastIndexOf("6304");
  if (crcAt === -1 || crcAt !== text.length - 8 || crc16(text.slice(0, crcAt + 4)) !== text.slice(crcAt + 4).toUpperCase()) {
    return { kind: "invalid", reason: "checksum" };
  }
  const fields = readFields(text);
  if (!fields) return { kind: "invalid", reason: "format" };

  for (let id = 26; id <= 51; id += 1) {
    const sub = fields[String(id)] && readFields(fields[String(id)]);
    if (!sub || (sub["00"] || "").toUpperCase() !== "SG.PAYNOW") continue;
    const payeeType = sub["01"] === "2" ? "uen" : sub["01"] === "0" ? "mobile" : null;
    if (!payeeType || !sub["02"]) return { kind: "other_payment" };
    const extra = fields["62"] ? readFields(fields["62"]) || {} : {};
    const amount = fields["54"] ? Number(fields["54"]) : null;
    return {
      kind: "paynow",
      payeeType,
      proxy: payeeType === "mobile" ? normaliseMobile(sub["02"]) : sub["02"].toUpperCase(),
      name: (fields["59"] || "").trim() || null,
      amount: amount && amount > 0 ? amount : null,
      editable: sub["03"] === "1",
      reference: extra["01"] || null,
      expiry: sub["04"] || null,
    };
  }
  return { kind: "other_payment" };
}

// The payee written the way it's saved on a transfer (and compared with past transfers and reports)
function payeeAccount(qr) {
  if (qr.kind !== "paynow") return null;
  return qr.payeeType === "uen" ? `PayNow UEN ${qr.proxy}` : `PayNow mobile ${qr.proxy}`;
}

// What the customer sees: never the full mobile number
function describePayee(qr) {
  if (qr.kind !== "paynow") return null;
  return qr.payeeType === "uen"
    ? { type: "Registered business", detail: `PayNow UEN ${qr.proxy}` }
    : { type: "Personal account", detail: `PayNow mobile ending ${qr.proxy.slice(-4)}` };
}

// ---------- The rules ----------

/**
 * @param qr      parseQr result
 * @param context { purpose: gov|charity|shop|person|null, paidBefore, reports }
 * @returns { verdict: stop|pause|gentle|ok|ask, code, title, detail }
 */
function assessQr(qr, context = {}) {
  if (qr.kind === "website") {
    return { verdict: "stop", code: "website", title: "This QR opens a website, not a payment", detail: "Scammers use QR codes to send people to fake bank pages. Don’t log in or enter card details on a website a QR code opens." };
  }
  if (qr.kind === "invalid") {
    return { verdict: "stop", code: "tampered", title: "This QR code has been changed or is damaged", detail: "Payment QR codes have a built-in check, and this one doesn’t match. Scammers sometimes stick their own QR over a real one. Ask the shop or sender for a new code." };
  }
  if (qr.kind === "text") {
    return { verdict: "stop", code: "not_payment", title: "This QR isn’t a payment", detail: "It doesn’t pay anyone, so there’s nothing to pay here." };
  }
  if (qr.kind === "other_payment") {
    return { verdict: "gentle", code: "unknown_payee", title: "SpellBreak couldn’t tell who this QR pays", detail: "Only pay if you trust where this QR came from." };
  }
  if (context.reports > 0) {
    return { verdict: "stop", code: "reported", title: "This payee has been reported as a scam", detail: `${context.reports === 1 ? "Another customer has" : `${context.reports} other customers have`} reported this payee to OCBC. Don’t pay unless you’re completely sure.` };
  }
  if (context.paidBefore) {
    return { verdict: "ok", code: "paid_before", title: "You’ve paid this payee before", detail: "" };
  }
  const purpose = PURPOSES[context.purpose] ? context.purpose : null;
  if (!purpose) return { verdict: "ask", code: "purpose", title: "What are you paying for?", detail: "" };

  if (qr.payeeType === "mobile" && purpose === "gov") {
    return { verdict: "pause", code: "personal_for_government", title: "This QR pays a person, not a government agency", detail: "You said this is a government fine, but this QR pays a personal account. Government fines are never paid to individuals." };
  }
  if (qr.payeeType === "mobile" && purpose === "charity") {
    return { verdict: "pause", code: "personal_for_charity", title: "This QR pays a person, not a charity", detail: "You said this is a donation, but this QR pays a personal account. Registered charities collect donations through their own business account." };
  }
  if (qr.payeeType === "mobile" && purpose === "shop") {
    return { verdict: "gentle", code: "personal_for_shop", title: "This pays a person, not a registered business", detail: "Some small sellers use their own PayNow. If you’re buying from a shop, check the name matches before you pay." };
  }
  return { verdict: "ok", code: qr.payeeType === "uen" ? "registered_business" : "person", title: qr.payeeType === "uen" ? "This QR pays a registered business" : "This QR pays a person", detail: "" };
}

module.exports = {
  PURPOSES,
  crc16,
  parseQr,
  payeeAccount,
  describePayee,
  assessQr,
};
