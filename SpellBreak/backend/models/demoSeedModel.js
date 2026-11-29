const sql = require("mssql");
const dbConfig = require("../dbConfig");

// SCRUM-19: SQL used only by scripts/seedSmartPause.js to load the synthetic demo accounts.
// Kept apart from transferModel so the app's own queries stay small.

async function rollbackQuietly(transaction) {
  try {
    await transaction.rollback();
  } catch (error) {
    // already rolled back by the driver, nothing more to do
  }
}

/**
 * Replaces a demo customer's bank account, payees and transfer history.
 * data: { account_name, balance,
 *         payees:    [{ payee_name, payee_account, days_ago }],
 *         transfers: [{ payee_name, payee_account, amount, days_ago }] }   (all 'completed')
 */
async function resetDemoAccount(userId, data) {
  const connection = await sql.connect(dbConfig);
  const transaction = new sql.Transaction(connection);
  await transaction.begin();

  try {
    const clear = new sql.Request(transaction);
    clear.input("user_id", sql.Int, userId);
    clear.input("account_name", sql.VarChar(50), data.account_name);
    clear.input("balance", sql.Decimal(12, 2), data.balance);
    await clear.query(`
      -- cases keep their details, they just stop pointing at the old transfers
      UPDATE Cases SET transfer_id = NULL WHERE transfer_id IN (SELECT id FROM Transfers WHERE user_id = @user_id);
      DELETE FROM PauseEvents WHERE transfer_id IN (SELECT id FROM Transfers WHERE user_id = @user_id);
      DELETE FROM Transfers WHERE user_id = @user_id;
      DELETE FROM SavedPayees WHERE user_id = @user_id;
      DELETE FROM BankAccounts WHERE user_id = @user_id;
      INSERT INTO BankAccounts (user_id, account_name, balance) VALUES (@user_id, @account_name, @balance);
    `);

    for (const p of data.payees) {
      const request = new sql.Request(transaction);
      request.input("user_id", sql.Int, userId);
      request.input("payee_name", sql.VarChar(100), p.payee_name);
      request.input("payee_account", sql.VarChar(50), p.payee_account);
      request.input("days_ago", sql.Int, p.days_ago);
      await request.query(`
        INSERT INTO SavedPayees (user_id, payee_name, payee_account, added_at)
        VALUES (@user_id, @payee_name, @payee_account, DATEADD(DAY, -@days_ago, SYSDATETIME()));
      `);
    }

    for (const t of data.transfers) {
      const request = new sql.Request(transaction);
      request.input("user_id", sql.Int, userId);
      request.input("payee_name", sql.VarChar(100), t.payee_name);
      request.input("payee_account", sql.VarChar(50), t.payee_account);
      request.input("amount", sql.Decimal(12, 2), t.amount);
      request.input("days_ago", sql.Int, t.days_ago);
      await request.query(`
        INSERT INTO Transfers (user_id, payee_name, payee_account, amount, status, created_at)
        VALUES (@user_id, @payee_name, @payee_account, @amount, 'completed', DATEADD(DAY, -@days_ago, SYSDATETIME()));
      `);
    }

    await transaction.commit();
  } catch (error) {
    await rollbackQuietly(transaction);
    console.error("Database error:", error);
    throw error;
  }
}

/**
 * Another (synthetic) customer reports a payee to OCBC: a cancelled transfer plus a case about it.
 * Skipped if this customer already reported this account. Returns true if a report was added.
 */
async function addPayeeReport(reporterId, report) {
  const connection = await sql.connect(dbConfig);
  const transaction = new sql.Transaction(connection);
  await transaction.begin();

  try {
    const exists = new sql.Request(transaction);
    exists.input("reporter_id", sql.Int, reporterId);
    exists.input("payee_account", sql.VarChar(50), report.payee_account);
    const found = await exists.query(`
      SELECT TOP 1 c.id FROM Cases c JOIN Transfers t ON t.id = c.transfer_id
      WHERE c.reporter_id = @reporter_id AND t.payee_account = @payee_account;
    `);
    if (found.recordset.length) {
      await rollbackQuietly(transaction);
      return false;
    }

    const transfer = new sql.Request(transaction);
    transfer.input("user_id", sql.Int, reporterId);
    transfer.input("payee_name", sql.VarChar(100), report.payee_name);
    transfer.input("payee_account", sql.VarChar(50), report.payee_account);
    transfer.input("amount", sql.Decimal(12, 2), report.amount);
    const created = await transfer.query(`
      INSERT INTO Transfers (user_id, payee_name, payee_account, amount, status, created_at)
      OUTPUT INSERTED.id
      VALUES (@user_id, @payee_name, @payee_account, @amount, 'cancelled', DATEADD(DAY, -4, SYSDATETIME()));
    `);
    const transferId = created.recordset[0].id;

    const insertCase = new sql.Request(transaction);
    insertCase.input("reporter_id", sql.Int, reporterId);
    insertCase.input("transfer_id", sql.Int, transferId);
    insertCase.input("amount", sql.Decimal(12, 2), report.amount);
    insertCase.input("amount_note", sql.NVarChar(150), report.amount_note);
    insertCase.input("summary", sql.NVarChar(sql.MAX), report.summary);
    insertCase.input("evidence", sql.NVarChar(sql.MAX), report.evidence);
    insertCase.input("signals", sql.NVarChar(sql.MAX), JSON.stringify(report.signals));
    const caseRow = await insertCase.query(`
      INSERT INTO Cases (reporter_id, transfer_id, status, priority, summary, risk_score, amount, amount_note,
                         scam_type, looks_like, source, evidence, signals, created_at, updated_at)
      OUTPUT INSERTED.id
      VALUES (@reporter_id, @transfer_id, 'in_review', 'high', @summary, 88, @amount, @amount_note,
              'Impersonation', 'Deepfake boss', 'Extension, Smart Pause', @evidence, @signals,
              DATEADD(DAY, -4, SYSDATETIME()), DATEADD(DAY, -4, SYSDATETIME()));
    `);

    const event = new sql.Request(transaction);
    event.input("case_id", sql.Int, caseRow.recordset[0].id);
    event.input("actor_user_id", sql.Int, reporterId);
    event.input("details", sql.NVarChar(sql.MAX), JSON.stringify({ action: "report", note: "Customer sent this case to OCBC" }));
    await event.query(`
      INSERT INTO CaseEvents (case_id, actor_user_id, event_type, details, created_at)
      VALUES (@case_id, @actor_user_id, 'created', @details, DATEADD(DAY, -4, SYSDATETIME()));
    `);

    await transaction.commit();
    return true;
  } catch (error) {
    await rollbackQuietly(transaction);
    console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  resetDemoAccount,
  addPayeeReport,
};
