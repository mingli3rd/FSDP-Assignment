const sql = require("mssql");
const dbConfig = require("../dbConfig");

// SCRUM-28: the known AI-scam library (ScamTypes table)
function rowToType(row) {
  return {
    code: row.code,
    name: row.name,
    explanation: row.explanation,
    channels: row.channels.split(",").map((c) => c.trim()).filter(Boolean),
    who_words: JSON.parse(row.who_words),
    usual_tricks: JSON.parse(row.usual_tricks),
  };
}

// All scam types, in library order
async function getAllScamTypes() {
  try {
    const connection = await sql.connect(dbConfig);
    const result = await connection.request().query(`
      SELECT code, name, explanation, channels, who_words, usual_tricks
      FROM ScamTypes
      ORDER BY sort_order, code;
    `);
    return result.recordset.map(rowToType);
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  getAllScamTypes,
};
