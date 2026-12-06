const sql = require("mssql");
const dbConfig = require("../dbConfig");

// SCRUM-49: QR payment checks (QrChecks table)

async function createQrCheck(userId, data) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("payload", sql.NVarChar(1000), data.payload);
    request.input("qr_kind", sql.VarChar(20), data.qr_kind);
    request.input("payee_type", sql.VarChar(10), data.payee_type || null);
    request.input("payee_account", sql.VarChar(50), data.payee_account || null);
    request.input("payee_name", sql.VarChar(100), data.payee_name || null);
    request.input("amount", sql.Decimal(12, 2), data.amount || null);
    request.input("verdict", sql.VarChar(10), data.verdict);
    request.input("verdict_code", sql.VarChar(40), data.verdict_code);
    request.input("protection_on", sql.Bit, data.protection_on ? 1 : 0);
    const result = await request.query(`
      INSERT INTO QrChecks (user_id, payload, qr_kind, payee_type, payee_account, payee_name, amount, verdict, verdict_code, protection_on)
      OUTPUT INSERTED.id
      VALUES (@user_id, @payload, @qr_kind, @payee_type, @payee_account, @payee_name, @amount, @verdict, @verdict_code, @protection_on);
    `);
    return result.recordset[0].id;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// One of the customer's own QR checks, or null
async function getQrCheck(id, userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("id", sql.Int, id);
    request.input("user_id", sql.Int, userId);
    const result = await request.query(`SELECT * FROM QrChecks WHERE id = @id AND user_id = @user_id;`);
    const row = result.recordset[0];
    return row ? { ...row, amount: row.amount === null ? null : Number(row.amount), protection_on: Boolean(row.protection_on) } : null;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// The customer answered "What are you paying for?"
async function setPurpose(id, userId, purpose, verdict, verdictCode) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("id", sql.Int, id);
    request.input("user_id", sql.Int, userId);
    request.input("purpose", sql.VarChar(20), purpose);
    request.input("verdict", sql.VarChar(10), verdict);
    request.input("verdict_code", sql.VarChar(40), verdictCode);
    const result = await request.query(`
      UPDATE QrChecks SET purpose = @purpose, verdict = @verdict, verdict_code = @verdict_code
      WHERE id = @id AND user_id = @user_id AND user_action IS NULL;
    `);
    return result.rowsAffected[0] === 1;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

/**
 * What the customer did: 'paid', 'cancelled' or 'reported' (only once per QR check).
 * links: { transferId, caseId }
 */
async function recordDecision(id, userId, action, links = {}) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("id", sql.Int, id);
    request.input("user_id", sql.Int, userId);
    request.input("user_action", sql.VarChar(20), action);
    request.input("transfer_id", sql.Int, links.transferId || null);
    request.input("case_id", sql.Int, links.caseId || null);
    const result = await request.query(`
      UPDATE QrChecks
      SET user_action = @user_action, transfer_id = @transfer_id, case_id = @case_id, decided_at = SYSDATETIME()
      WHERE id = @id AND user_id = @user_id AND user_action IS NULL;
    `);
    return result.rowsAffected[0] === 1;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// How many OTHER customers reported this QR payee to OCBC (cases staff released as not a scam don't count).
// accountKey: the payee account in upper case with only letters and digits, e.g. 'PAYNOWMOBILE6591234567'
async function countQrReports(accountKey, excludeUserId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("account_key", sql.VarChar(60), accountKey);
    request.input("user_id", sql.Int, excludeUserId);
    const result = await request.query(`
      SELECT COUNT(DISTINCT q.user_id) AS reports
      FROM QrChecks q
      JOIN Cases c ON c.id = q.case_id
      WHERE q.user_action = 'reported' AND q.user_id <> @user_id
        AND (c.resolution IS NULL OR c.resolution <> 'released')
        AND REPLACE(REPLACE(REPLACE(UPPER(q.payee_account), ' ', ''), '-', ''), '.', '') = @account_key;
    `);
    return result.recordset[0].reports;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  createQrCheck,
  getQrCheck,
  setPurpose,
  recordDecision,
  countQrReports,
};
