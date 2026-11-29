const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const agents = require("../services/ai/agents");
const { AiNotConfiguredError } = require("../services/ai/openaiClient");
const checkModel = require("../models/checkModel");
const riskRules = require("../services/riskRules");
const scamLibrary = require("../services/scamLibrary");
const smartPause = require("../services/smartPause");
const media = require("../services/deepfake/frames");
const { detectDeepfake } = require("../services/deepfake/detect");

// Optional: the payment the customer is about to make (SCRUM-56 payee match).
// The transaction risk is never taken from the browser. It will come from the Smart Pause check (SCRUM-19).
function paymentFrom(body) {
  const payeeName = (body.payee_name || "").trim();
  const payeeAccount = (body.payee_account || "").trim();
  if (!payeeName && !payeeAccount) return null;
  const amount = Number(body.amount);
  return {
    payee_name: payeeName,
    payee_account: payeeAccount,
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
  };
}

// SCRUM-19: the payment's own risk, from the customer's account history on the server.
// Anything the browser sends as a "risk" is ignored. If the customer has no demo bank account,
// or the account can't be read, the check simply goes on without a transaction risk.
async function withTransactionRisk(userId, payment) {
  if (!payment || !payment.amount || !payment.payee_account) return payment;
  try {
    const { assessment, account } = await smartPause.assessForUser(userId, payment);
    if (!account) return payment;
    return { ...payment, transaction_risk: assessment.score, transaction_reasons: assessment.reasons };
  } catch (error) {
    console.error("Smart Pause check error:", error.message);
    return payment;
  }
}

// POST /api/checks - run the AI check on a message/link or an image, save it, return the result
async function createCheck(req, res) {
  const { mode, source, text } = req.body;

  let analysis;
  try {
    analysis = await agents.analyze({
      text: mode === "text" ? text : null,
      note: mode === "image" ? text : null, // optional note sent with an image
      source,
      images: mode === "image" ? [{ buffer: req.file.buffer, mimetype: req.file.mimetype }] : [],
      payment: await withTransactionRisk(req.user.id, paymentFrom(req.body)),
    });
  } catch (error) {
    console.error("AI check error:", error);
    if (error instanceof AiNotConfiguredError) {
      return res.status(503).json({ error: "The AI check isn't set up on this server yet." });
    }
    return res.status(502).json({ error: "The AI check failed. Please try again in a moment." });
  }

  // SCRUM-28: which known AI scam this looks like. Only masked text is used.
  await scamLibrary.attachMatch(analysis.final, {
    texts: [analysis.maskedText, analysis.maskedNote].filter(Boolean),
    source,
    mediaType: mode,
  });

  // Save the check. If saving fails, still give the customer their result.
  let checkId = null;
  try {
    checkId = await checkModel.createCheck({
      userId: req.user.id,
      mediaType: mode,
      source,
      maskedText: mode === "text" ? analysis.maskedText : analysis.maskedNote || null, // masked only, never the original
      result: analysis.final,
    });
  } catch (error) {
    console.error("Controller error (saving check):", error);
  }

  res.status(checkId ? 201 : 200).json({
    checkId,
    saved: Boolean(checkId),
    final: analysis.final,
    privacy: analysis.privacy, // how many card numbers / NRICs / OTPs were hidden
  });
}

// ---------- SCRUM-35: video call or voice note ----------
const MAX_SECONDS = 120;
const EXTENSIONS = {
  "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm", "video/x-m4v": ".m4v",
  "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/m4a": ".m4a",
  "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/webm": ".webm", "audio/ogg": ".ogg",
};

// Used when there is nothing to send to the AI (a silent video with no note):
// the result then comes from the deepfake scan and the rules alone.
const NOTHING_SAID = {
  level: "no_common_signs",
  confidence: 0,
  claimed_identity: "",
  requested_action: "",
  tricks: [],
  extracted: { links: [], phone_numbers: [], bank_accounts: [] },
  scam_type: "none",
  ai_indicators: { public_figure_endorsement: false, claims_known_person: false, personal_details_used: false, ai_generated_signs: [] },
  safe_actions: ["Call them back on a number you already have before you pay anything"],
};

// POST /api/checks/media - scan a video call or voice note for deepfake signs and scam tricks
async function createMediaCheck(req, res) {
  const { source, note } = req.body;
  const noteText = typeof note === "string" && note.trim() ? note.trim() : null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spellbreak-")); // deleted in finally

  try {
    const file = path.join(dir, `input${EXTENSIONS[req.file.mimetype] || ".bin"}`);
    fs.writeFileSync(file, req.file.buffer);
    const fileHash = crypto.createHash("sha256").update(req.file.buffer).digest("hex");

    // 1. What's in the file
    let info;
    try {
      info = await media.probe(file);
    } catch (error) {
      console.error("ffmpeg error:", error);
      return res.status(500).json({ error: "The video tools aren't set up on this server. Run npm install in SpellBreak/backend." });
    }
    if (!info.hasVideo && !info.hasAudio) {
      return res.status(400).json({ error: "We couldn't read this file. Try an MP4 video or an MP3 voice note." });
    }
    if (info.duration && info.duration > MAX_SECONDS) {
      return res.status(400).json({ error: "Keep recordings under 2 minutes. Trim it to the part where they ask for money." });
    }

    // 2. Frames for the deepfake scan, audio for the transcript
    const frames = info.hasVideo ? await media.extractFrames(file, { duration: info.duration }) : [];
    const audioPath = info.hasAudio ? await media.extractAudio(file) : null;

    // 3. Deepfake scan (SCRUM-55). Never throws: "couldn't check" if the provider fails.
    const deepfake = await detectDeepfake({ frames, audioPath, fileHash });

    // 4. AI check of what was said, with the deepfake score and the payee going into the rules (SCRUM-56)
    const payment = await withTransactionRisk(req.user.id, paymentFrom(req.body));
    let analysis = null;
    let aiNote = "";
    if (audioPath || noteText) {
      try {
        analysis = await agents.analyze({ text: noteText, source, audioPath, payment, extras: { deepfakeScore: deepfake.videoScore } });
      } catch (error) {
        console.error("AI check error:", error);
        aiNote =
          error instanceof AiNotConfiguredError
            ? "The AI check of what was said isn't set up on this server yet, so this result is based on the video scan only."
            : "The AI check of what was said failed, so this result is based on the video scan only.";
      }
    }
    const final = analysis
      ? analysis.final
      : riskRules.applyRules(NOTHING_SAID, { text: "", payment, deepfakeScore: deepfake.videoScore });
    const voice = analysis ? analysis.findings.find((f) => f.agent === "voice") : null;
    const transcript = voice ? voice.transcript : ""; // already masked by the voice agent

    // SCRUM-28: which known AI scam this looks like (masked text and transcript only)
    await scamLibrary.attachMatch(final, {
      texts: [analysis ? analysis.maskedText : null, transcript].filter(Boolean),
      source,
      mediaType: info.hasVideo ? "video" : "audio",
    });

    // 5. Save: masked transcript and scores only, never the video or audio
    let checkId = null;
    try {
      checkId = await checkModel.createCheck({
        userId: req.user.id,
        mediaType: info.hasVideo ? "video" : "audio",
        source,
        maskedText: transcript || (analysis ? analysis.maskedText : null) || null,
        result: final,
        deepfake,
      });
    } catch (error) {
      console.error("Controller error (saving check):", error);
    }

    // Frame pictures go back to the browser for the result screen, but are never saved
    const scanFrames = frames.map((f) => {
      const scored = deepfake.frames.find((d) => d.position === f.position) || {};
      return { ...scored, position: f.position, image: `data:image/jpeg;base64,${f.buffer.toString("base64")}` };
    });

    res.status(checkId ? 201 : 200).json({
      checkId,
      saved: Boolean(checkId),
      final,
      deepfake: { ...deepfake, frames: scanFrames },
      transcript,
      duration: info.duration,
      notes: [deepfake.note, aiNote].filter(Boolean),
      privacy: analysis ? analysis.privacy : { cards: 0, nric: 0, otp: 0 },
    });
  } catch (error) {
    console.error("Media check error:", error);
    res.status(500).json({ error: "We couldn't check this recording. Please try another file." });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true }); // the upload never stays on the server
  }
}

// GET /api/checks/mine - the customer's check history
async function getMyChecks(req, res) {
  try {
    const checks = await checkModel.getChecksByUser(req.user.id);
    res.status(200).json(checks);
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error loading your checks" });
  }
}

// GET /api/checks/:id - one of the customer's own checks
async function getCheck(req, res) {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ error: "Invalid check ID" });
    }
    const check = await checkModel.getCheckById(id, req.user.id);
    if (!check) {
      return res.status(404).json({ error: "Check not found" });
    }
    res.status(200).json(check);
  } catch (error) {
    console.error("Controller error:", error);
    res.status(500).json({ error: "Error loading check" });
  }
}

module.exports = {
  createCheck,
  createMediaCheck,
  getMyChecks,
  getCheck,
};
