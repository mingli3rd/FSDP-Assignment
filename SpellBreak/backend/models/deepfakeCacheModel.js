const sql = require("mssql");
const dbConfig = require("../dbConfig");

// SCRUM-55: deepfake scan results, keyed by the sha256 of the file.
// Re-checking the same demo video costs no free-plan operations and comes back instantly.
// Only scores are stored, never the image or video itself.

async function get(fileHash) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("file_hash", sql.Char(64), fileHash);
    const result = await request.query(`SELECT result FROM DeepfakeScans WHERE file_hash = @file_hash`);
    return result.recordset[0] ? JSON.parse(result.recordset[0].result) : null;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

async function set(fileHash, provider, scan) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("file_hash", sql.Char(64), fileHash);
    request.input("provider", sql.VarChar(30), provider);
    request.input("result", sql.NVarChar(sql.MAX), JSON.stringify(scan));
    await request.query(`
      IF NOT EXISTS (SELECT 1 FROM DeepfakeScans WHERE file_hash = @file_hash)
        INSERT INTO DeepfakeScans (file_hash, provider, result) VALUES (@file_hash, @provider, @result)
    `);
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  get,
  set,
};
