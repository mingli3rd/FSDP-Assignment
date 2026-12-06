const sql = require("mssql");
const dbConfig = require("../dbConfig");

// SCRUM-19: simulated bank accounts, payees and transfers for Smart Pause

class InsufficientFundsError extends Error {
  constructor() {
    super("Not enough money in the account");
    this.name = "InsufficientFundsError";
  }
}

async function rollbackQuietly(transaction) {
  try {
    await transaction.rollback();
  } catch (error) {
    // already rolled back by the driver, nothing more to do
  }
}

// The customer's account, or null if they don't have one yet
async function getAccount(userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    const result = await request.query(`
      SELECT user_id, account_name, balance FROM BankAccounts WHERE user_id = @user_id;
    `);
    const row = result.recordset[0];
    return row ? { ...row, balance: Number(row.balance) } : null;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// Opens a (simulated) account for a customer who doesn't have one yet. Does nothing if they do.
async function openAccount(userId, openingBalance) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("balance", sql.Decimal(12, 2), openingBalance);
    await request.query(`
      IF NOT EXISTS (SELECT 1 FROM BankAccounts WHERE user_id = @user_id)
        INSERT INTO BankAccounts (user_id, balance) VALUES (@user_id, @balance);
    `);
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

async function getSavedPayees(userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    const result = await request.query(`
      SELECT id, payee_name, payee_account, added_at
      FROM SavedPayees
      WHERE user_id = @user_id
      ORDER BY payee_name;
    `);
    return result.recordset;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

async function savePayee(userId, payeeName, payeeAccount) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("payee_name", sql.VarChar(100), payeeName);
    request.input("payee_account", sql.VarChar(50), payeeAccount);
    const result = await request.query(`
      INSERT INTO SavedPayees (user_id, payee_name, payee_account)
      OUTPUT INSERTED.id, INSERTED.payee_name, INSERTED.payee_account, INSERTED.added_at
      VALUES (@user_id, @payee_name, @payee_account);
    `);
    return result.recordset[0];
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// Completed transfers in the last few days (the history Smart Pause compares against)
async function getTransferHistory(userId, days) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("days", sql.Int, days);
    const result = await request.query(`
      SELECT payee_name, payee_account, amount, created_at
      FROM Transfers
      WHERE user_id = @user_id AND status = 'completed'
        AND created_at >= DATEADD(DAY, -@days, SYSDATETIME());
    `);
    return result.recordset.map((r) => ({ ...r, amount: Number(r.amount) }));
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// Has the customer ever completed a transfer to this account? (SCRUM-49: "paid this payee before")
// accountKey: the account in upper case with only letters and digits
async function hasPaidPayee(userId, accountKey) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("account_key", sql.VarChar(60), accountKey);
    const result = await request.query(`
      SELECT TOP 1 1 AS paid FROM Transfers
      WHERE user_id = @user_id AND status = 'completed'
        AND REPLACE(REPLACE(REPLACE(UPPER(payee_account), ' ', ''), '-', ''), '.', '') = @account_key;
    `);
    return result.recordset.length > 0;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// The latest transfers of any status, for the account screen
async function getRecentTransfers(userId, limit) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("limit", sql.Int, limit);
    const result = await request.query(`
      SELECT TOP (@limit) id, payee_name, payee_account, amount, status, created_at
      FROM Transfers
      WHERE user_id = @user_id
      ORDER BY created_at DESC, id DESC;
    `);
    return result.recordset.map((r) => ({ ...r, amount: Number(r.amount) }));
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// How many OTHER customers reported a case about a transfer to this account
// (cases staff released as not a scam don't count).
// accountKey: the account in upper case with only letters and digits, e.g. 'UOB4513022291'
async function countReportsForAccount(accountKey, excludeUserId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("account_key", sql.VarChar(50), accountKey);
    request.input("user_id", sql.Int, excludeUserId);
    const result = await request.query(`
      SELECT COUNT(DISTINCT c.reporter_id) AS reports
      FROM Cases c
      JOIN Transfers t ON t.id = c.transfer_id
      WHERE c.reporter_id <> @user_id
        AND (c.resolution IS NULL OR c.resolution <> 'released')
        AND REPLACE(REPLACE(REPLACE(UPPER(t.payee_account), ' ', ''), '-', ''), '.', '') = @account_key;
    `);
    return result.recordset[0].reports;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// Takes the money out of the account inside a transaction. Throws if there isn't enough.
async function debit(transaction, userId, amount) {
  const request = new sql.Request(transaction);
  request.input("user_id", sql.Int, userId);
  request.input("amount", sql.Decimal(12, 2), amount);
  const result = await request.query(`
    UPDATE BankAccounts SET balance = balance - @amount
    WHERE user_id = @user_id AND balance >= @amount;
  `);
  if (result.rowsAffected[0] !== 1) throw new InsufficientFundsError();
}

/**
 * Saves a transfer. 'completed' takes the money out; 'paused' also saves the Smart Pause event.
 * @returns the new transfer's id
 */
async function createTransfer(userId, transfer, status, pauseReasons = []) {
  const connection = await sql.connect(dbConfig);
  const transaction = new sql.Transaction(connection);
  await transaction.begin();

  try {
    const insert = new sql.Request(transaction);
    insert.input("user_id", sql.Int, userId);
    insert.input("payee_name", sql.VarChar(100), transfer.payee_name);
    insert.input("payee_account", sql.VarChar(50), transfer.payee_account);
    insert.input("amount", sql.Decimal(12, 2), transfer.amount);
    insert.input("status", sql.VarChar(20), status);
    const created = await insert.query(`
      INSERT INTO Transfers (user_id, payee_name, payee_account, amount, status)
      OUTPUT INSERTED.id
      VALUES (@user_id, @payee_name, @payee_account, @amount, @status);
    `);
    const transferId = created.recordset[0].id;

    if (status === "completed") await debit(transaction, userId, transfer.amount);

    if (status === "paused") {
      const pause = new sql.Request(transaction);
      pause.input("transfer_id", sql.Int, transferId);
      pause.input("trigger_reason", sql.VarChar(255), pauseReasons.join("; ").slice(0, 255));
      await pause.query(`
        INSERT INTO PauseEvents (transfer_id, trigger_reason) VALUES (@transfer_id, @trigger_reason);
      `);
    }

    await transaction.commit();
    return transferId;
  } catch (error) {
    await rollbackQuietly(transaction);
    if (!(error instanceof InsufficientFundsError)) console.error("Database error:", error);
    throw error;
  }
}

// One of the customer's own transfers, or null
async function getTransferForUser(transferId, userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("id", sql.Int, transferId);
    request.input("user_id", sql.Int, userId);
    const result = await request.query(`
      SELECT id, user_id, payee_name, payee_account, amount, status, created_at
      FROM Transfers
      WHERE id = @id AND user_id = @user_id;
    `);
    const row = result.recordset[0];
    return row ? { ...row, amount: Number(row.amount) } : null;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

/**
 * Records what the customer did with a paused transfer.
 *   action:    'proceeded' | 'cancelled' | 'verified' | 'reported' (PauseEvents.user_action)
 *   newStatus: the transfer's new status ('completed' takes the money out)
 *   resolved:  false while the customer is still checking (e.g. went to verify first)
 *   links:     when reported, { caseId, checkId } to tie the customer's case to this transfer
 *              (and to the check they ran), so the payee counts as reported for other customers
 */
async function recordPauseDecision(transferId, userId, action, newStatus, resolved, links = {}) {
  const connection = await sql.connect(dbConfig);
  const transaction = new sql.Transaction(connection);
  await transaction.begin();

  try {
    const update = new sql.Request(transaction);
    update.input("id", sql.Int, transferId);
    update.input("user_id", sql.Int, userId);
    update.input("status", sql.VarChar(20), newStatus);
    const changed = await update.query(`
      UPDATE Transfers SET status = @status
      OUTPUT INSERTED.amount
      WHERE id = @id AND user_id = @user_id AND status = 'paused';
    `);
    if (!changed.recordset.length) {
      await rollbackQuietly(transaction);
      return false; // not this customer's paused transfer
    }

    if (newStatus === "completed") await debit(transaction, userId, Number(changed.recordset[0].amount));

    const event = new sql.Request(transaction);
    event.input("transfer_id", sql.Int, transferId);
    event.input("user_action", sql.VarChar(20), action);
    event.input("resolved", sql.Bit, resolved ? 1 : 0);
    await event.query(`
      UPDATE PauseEvents
      SET user_action = @user_action,
          resolved_at = CASE WHEN @resolved = 1 THEN SYSDATETIME() ELSE NULL END
      WHERE id = (SELECT MAX(id) FROM PauseEvents WHERE transfer_id = @transfer_id);
    `);

    if (links.caseId) {
      const link = new sql.Request(transaction);
      link.input("case_id", sql.Int, links.caseId);
      link.input("transfer_id", sql.Int, transferId);
      link.input("user_id", sql.Int, userId);
      link.input("check_id", sql.Int, links.checkId || null);
      // Only the customer's own case, and only their own check
      await link.query(`
        UPDATE Cases
        SET transfer_id = @transfer_id,
            check_id = CASE WHEN @check_id IS NOT NULL
                             AND EXISTS (SELECT 1 FROM ContentChecks WHERE id = @check_id AND user_id = @user_id)
                            THEN @check_id ELSE check_id END
        WHERE id = @case_id AND reporter_id = @user_id;
      `);
    }

    await transaction.commit();
    return true;
  } catch (error) {
    await rollbackQuietly(transaction);
    if (!(error instanceof InsufficientFundsError)) console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  InsufficientFundsError,
  getAccount,
  openAccount,
  getSavedPayees,
  savePayee,
  getTransferHistory,
  hasPaidPayee,
  getRecentTransfers,
  countReportsForAccount,
  createTransfer,
  getTransferForUser,
  recordPauseDecision,
};
