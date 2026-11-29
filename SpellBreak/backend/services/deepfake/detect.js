// SCRUM-55: one deepfake check for every part of SpellBreak.
//
//   detectDeepfake({ frames, imagePath, image, audioPath, fileHash })
//     frames:    [{ position (seconds), buffer, mimetype }] from a video (see frames.js)
//     imagePath / image: one picture, from disk or an upload { buffer, mimetype }
//     audioPath: voice deepfake check, done by the voice model service (SCRUM-57, not built yet)
//     fileHash:  sha256 of the original file, so the same file is never checked twice
//
//   returns {
//     provider, cached,
//     videoScore, videoLevel,   0-1 (highest frame score) and high / medium / low / couldnt_check
//     imageScore, imageLevel,
//     voiceScore, voiceLevel,   null / couldnt_check until SCRUM-57
//     frames: [{ position, deepfake, aiGenerated, score, level }],
//     note                      why something couldn't be checked, if it couldn't
//   }
//
// It never throws: if the provider fails, the score is null ("couldn't check") and the rest of
// the analysis carries on. Only synthetic or fictional media may be sent (see README).

const crypto = require("crypto");
const fs = require("fs");

const HIGH = 0.7;
const MEDIUM = 0.4;
const FREE_PLAN_GAP_MS = 1100; // the free plan allows 1 request per second

function levelOf(score) {
  if (score === null || score === undefined) return "couldnt_check";
  if (score >= HIGH) return "high";
  if (score >= MEDIUM) return "medium";
  return "low";
}

// One number per frame: the stronger of "face swapped" and "made by AI"
function frameScore(r) {
  const values = [r.deepfake, r.aiGenerated].filter((v) => typeof v === "number");
  return values.length ? Math.max(...values) : null;
}

const hashOf = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Predictable fake scores for testing without an API key (DEEPFAKE_MOCK=true).
// The result says provider "mock" so it is never mistaken for a real scan.
const mockClient = {
  provider: "mock",
  async checkImage({ buffer }) {
    const n = buffer ? buffer[Math.floor(buffer.length / 2)] / 255 : 0.5;
    return { deepfake: Math.round((0.55 + 0.4 * n) * 100) / 100, aiGenerated: 0.1, operations: 0 };
  },
};

/**
 * Builds detectDeepfake with its parts passed in, so tests can use a fake provider and cache.
 * client: { provider, checkImage({ buffer, mimetype }) }
 * cache:  { get(hash) -> result | null, set(hash, provider, result) }
 */
function createDetector({ client, cache = null, gapMs = FREE_PLAN_GAP_MS }) {
  return async function detectDeepfake(input = {}) {
    const frames = input.frames || [];
    let image = input.image || null;
    if (!image && input.imagePath) {
      try {
        image = { buffer: fs.readFileSync(input.imagePath), mimetype: input.imagePath.endsWith(".png") ? "image/png" : "image/jpeg" };
      } catch (error) {
        image = null;
      }
    }

    const empty = {
      provider: client.provider,
      cached: false,
      videoScore: null,
      videoLevel: "couldnt_check",
      imageScore: null,
      imageLevel: "couldnt_check",
      voiceScore: null, // SCRUM-57 (voice model service) plugs in here
      voiceLevel: "couldnt_check",
      frames: [],
      note: input.audioPath ? "Voice deepfake check is not available yet." : "",
    };
    if (!frames.length && !image) {
      return { ...empty, note: input.audioPath ? "Voice deepfake check is not available yet." : "Nothing to scan." };
    }

    // Cache: same file = same answer, and it costs no free-plan operations
    const hash = input.fileHash || (image ? hashOf(image.buffer) : null);
    if (cache && hash) {
      try {
        const hit = await cache.get(hash);
        if (hit) return { ...hit, cached: true };
      } catch (error) {
        console.error("Deepfake cache read failed:", error.message); // carry on without the cache
      }
    }

    const result = { ...empty };
    let failures = 0;
    let lastError = null;

    // Video frames, one at a time (free plan: 1 request per second)
    for (let i = 0; i < frames.length; i += 1) {
      const f = frames[i];
      try {
        if (i > 0 && gapMs) await sleep(gapMs);
        const r = await client.checkImage({ buffer: f.buffer, mimetype: f.mimetype || "image/jpeg" });
        const score = frameScore(r);
        result.frames.push({ position: f.position, deepfake: r.deepfake, aiGenerated: r.aiGenerated, score, level: levelOf(score) });
      } catch (error) {
        failures += 1;
        lastError = error;
        result.frames.push({ position: f.position, deepfake: null, aiGenerated: null, score: null, level: "couldnt_check" });
        if (error.name === "DeepfakeNotConfiguredError") break; // no keys: no point trying the other frames
      }
    }
    const scored = result.frames.map((f) => f.score).filter((s) => s !== null);
    if (scored.length) {
      result.videoScore = Math.round(Math.max(...scored) * 1000) / 1000; // the most suspicious frame decides
      result.videoLevel = levelOf(result.videoScore);
    }

    // A single image
    if (image) {
      try {
        const r = await client.checkImage(image);
        result.imageScore = frameScore(r);
        result.imageLevel = levelOf(result.imageScore);
      } catch (error) {
        failures += 1;
        lastError = error;
      }
    }

    if (lastError) {
      result.note =
        lastError.name === "DeepfakeNotConfiguredError"
          ? "The deepfake scan isn't set up on this server yet."
          : `The deepfake scan couldn't check ${failures === frames.length + (image ? 1 : 0) ? "this file" : "some frames"}.`;
      console.error("Deepfake scan error:", lastError.message);
    }

    // Only cache real answers, so a failed scan is tried again next time
    const gotAnswer = result.videoScore !== null || result.imageScore !== null;
    if (cache && hash && gotAnswer && !lastError) {
      try {
        await cache.set(hash, client.provider, result);
      } catch (error) {
        console.error("Deepfake cache write failed:", error.message);
      }
    }
    return result;
  };
}

// The real one: Sightengine + the MSSQL cache, or the mock when DEEPFAKE_MOCK=true
function detectDeepfake(input) {
  const mock = process.env.DEEPFAKE_MOCK === "true";
  const client = mock ? mockClient : require("./sightengine");
  const cache = mock ? null : require("../../models/deepfakeCacheModel");
  return createDetector({ client, cache, gapMs: mock ? 0 : FREE_PLAN_GAP_MS })(input);
}

module.exports = {
  HIGH,
  MEDIUM,
  levelOf,
  frameScore,
  hashOf,
  createDetector,
  detectDeepfake,
};
