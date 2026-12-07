// Builds a PayNow QR payload the way bank apps do (EMVCo fields + CRC-16 checksum).
// Synthetic payees only. Shared by the integration tests and the E2E fixture server.
const { crc16 } = require("../../services/qrCheck");

const field = (id, value) => id + String(value.length).padStart(2, "0") + value;

function paynowQr({ type, proxy, name, amount, editable = false, reference }) {
  const s =
    field("00", "01") +
    field("01", "12") +
    field("26", field("00", "SG.PAYNOW") + field("01", type === "uen" ? "2" : "0") + field("02", proxy) + field("03", editable ? "1" : "0")) +
    field("52", "0000") +
    field("53", "702") +
    (amount ? field("54", amount) : "") +
    field("58", "SG") +
    field("59", name) +
    field("60", "Singapore") +
    (reference ? field("62", field("01", reference)) : "") +
    "6304";
  return s + crc16(s);
}

module.exports = { paynowQr };
