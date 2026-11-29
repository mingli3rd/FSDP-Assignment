const sql = require("mssql");
const dbConfig = require("../dbConfig");

// SCRUM-19: the customer's SpellBreak extension settings (ExtensionSettings table)

// API name -> column. The API uses the same feature names as the mobile app.
const FEATURE_COLUMNS = {
  pause: "smart_pause",
  spellbreak: "payment_check",
  qr: "qr_check",
  login: "login_guard",
  statement: "statement_shield",
  second_session: "second_session",
};

// What a customer gets before they change anything: the extension off, the features ready
const DEFAULTS = {
  extension_on: false,
  features: { pause: true, spellbreak: true, qr: true, login: true, statement: true, second_session: false },
  pause_threshold: 2,
};

function rowToSettings(row) {
  if (!row) return { ...DEFAULTS, features: { ...DEFAULTS.features } };
  const features = {};
  Object.entries(FEATURE_COLUMNS).forEach(([key, column]) => (features[key] = Boolean(row[column])));
  return { extension_on: Boolean(row.extension_on), features, pause_threshold: Number(row.pause_threshold) };
}

async function getSettings(userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    const result = await request.query(`SELECT * FROM ExtensionSettings WHERE user_id = @user_id;`);
    return rowToSettings(result.recordset[0]);
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// Saves the full settings (the controller merges a change into the current settings first)
async function saveSettings(userId, settings) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("extension_on", sql.Bit, settings.extension_on ? 1 : 0);
    Object.entries(FEATURE_COLUMNS).forEach(([key, column]) => request.input(column, sql.Bit, settings.features[key] ? 1 : 0));
    request.input("pause_threshold", sql.TinyInt, settings.pause_threshold);
    await request.query(`
      MERGE ExtensionSettings AS target
      USING (SELECT @user_id AS user_id) AS source
      ON target.user_id = source.user_id
      WHEN MATCHED THEN UPDATE SET
        extension_on = @extension_on, smart_pause = @smart_pause, payment_check = @payment_check,
        qr_check = @qr_check, login_guard = @login_guard, statement_shield = @statement_shield,
        second_session = @second_session, pause_threshold = @pause_threshold, updated_at = SYSDATETIME()
      WHEN NOT MATCHED THEN INSERT
        (user_id, extension_on, smart_pause, payment_check, qr_check, login_guard, statement_shield, second_session, pause_threshold)
        VALUES (@user_id, @extension_on, @smart_pause, @payment_check, @qr_check, @login_guard, @statement_shield, @second_session, @pause_threshold);
    `);
    return settings;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  DEFAULTS,
  getSettings,
  saveSettings,
};
