const sql = require("mssql");
const dbConfig = require("../dbConfig");

// Map the AI's 3 levels onto the ContentChecks.risk_level column
const RISK_LEVEL = { likely_scam: "high", some_signs: "medium", no_common_signs: "low" };
const LEVEL_FROM_RISK = { high: "likely_scam", medium: "some_signs", low: "no_common_signs" };

// Save one check. Only the MASKED text is stored, never the original.
// Uploaded images are not stored (media_url stays null) to keep personal data out of the database.
async function createCheck({ userId, mediaType, source, maskedText, result, deepfake = null }) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    request.input("media_type", sql.VarChar, mediaType);
    request.input("source", sql.VarChar, source || null);
    request.input("transcript", sql.NVarChar, maskedText || null);
    // ai_score = the final 0-100 risk score from the rules (SCRUM-56); the AI's own confidence goes in explanation
    const score = result.risk ? result.risk.score : Math.round(result.confidence * 100);
    request.input("ai_score", sql.Decimal(5, 2), score);
    request.input("risk_level", sql.VarChar, RISK_LEVEL[result.level]);
    request.input("scam_type", sql.VarChar, result.scam_type);
    request.input(
      "signals",
      sql.NVarChar,
      JSON.stringify({
        tricks: result.tricks,
        extracted: result.extracted,
        ai_indicators: result.ai_indicators,
        risk_rules: result.risk ? result.risk.rules : [],
        risk_reasons: result.risk ? result.risk.reasons : [],
        // SCRUM-28: the known scam type it was matched to
        matched_type: result.match ? { code: result.match.code, strength: result.match.strength } : null,
        // SCRUM-55: deepfake scores only (never the media)
        deepfake: deepfake
          ? { provider: deepfake.provider, videoScore: deepfake.videoScore, videoLevel: deepfake.videoLevel, imageScore: deepfake.imageScore }
          : null,
      })
    );
    request.input(
      "explanation",
      sql.NVarChar,
      JSON.stringify({
        claimed_identity: result.claimed_identity,
        requested_action: result.requested_action,
        safe_actions: result.safe_actions,
        confidence: result.confidence,
      })
    );

    const res = await request.query(`
      INSERT INTO ContentChecks (user_id, media_type, source, transcript, ai_score, risk_level, scam_type, signals, explanation)
      VALUES (@user_id, @media_type, @source, @transcript, @ai_score, @risk_level, @scam_type, @signals, @explanation);
      SELECT SCOPE_IDENTITY() AS id;
    `);
    return res.recordset[0].id;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// Turns a database row back into the same result format the API returns
function rowToCheck(row) {
  const signals = row.signals ? JSON.parse(row.signals) : {};
  const explanation = row.explanation ? JSON.parse(row.explanation) : {};
  return {
    id: row.id,
    media_type: row.media_type,
    source: row.source,
    text: row.transcript,
    created_at: row.created_at,
    deepfake: signals.deepfake || null, // SCRUM-55: scores only
    result: {
      level: LEVEL_FROM_RISK[row.risk_level],
      confidence: typeof explanation.confidence === "number" ? explanation.confidence : null,
      claimed_identity: explanation.claimed_identity || "",
      requested_action: explanation.requested_action || "",
      tricks: signals.tricks || [],
      extracted: signals.extracted || { links: [], phone_numbers: [], bank_accounts: [] },
      scam_type: row.scam_type,
      ai_indicators: signals.ai_indicators || {},
      safe_actions: explanation.safe_actions || [],
      matched_type: signals.matched_type || null,
      risk: {
        score: row.ai_score === null ? null : Number(row.ai_score),
        rules: signals.risk_rules || [],
        reasons: signals.risk_reasons || [],
      },
    },
  };
}

// A customer's own checks, newest first
async function getChecksByUser(userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("user_id", sql.Int, userId);
    const res = await request.query(`
      SELECT TOP 50 id, media_type, source, transcript, ai_score, risk_level, scam_type, signals, explanation, created_at
      FROM ContentChecks
      WHERE user_id = @user_id
      ORDER BY created_at DESC
    `);
    return res.recordset.map(rowToCheck);
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

// One check, scoped to its owner so customers can't read each other's checks
async function getCheckById(checkId, userId) {
  try {
    const connection = await sql.connect(dbConfig);
    const request = connection.request();
    request.input("id", sql.Int, checkId);
    request.input("user_id", sql.Int, userId);
    const res = await request.query(`
      SELECT id, media_type, source, transcript, ai_score, risk_level, scam_type, signals, explanation, created_at
      FROM ContentChecks
      WHERE id = @id AND user_id = @user_id
    `);
    return res.recordset[0] ? rowToCheck(res.recordset[0]) : null;
  } catch (error) {
    console.error("Database error:", error);
    throw error;
  }
}

module.exports = {
  createCheck,
  getChecksByUser,
  getCheckById,
  rowToCheck,
};
