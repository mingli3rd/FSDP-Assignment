// SCRUM-55: the only file that talks to Sightengine (https://sightengine.com).
// Swapping provider later means changing only this file.
//
// Two Sightengine models are used on every image or video frame:
//   deepfake -> type.deepfake      0-1, a real face swapped or edited by AI
//   genai    -> type.ai_generated  0-1, the whole picture made by AI
// Video frames are sent one by one to the IMAGE endpoint, because video checks
// are not on the free plan. The free plan allows 2,000 operations a month (max 500 a day),
// so detect.js caches results and only sends a few frames per video.
//
// Settings come from .env (never put the keys anywhere else):
//   SIGHTENGINE_API_USER, SIGHTENGINE_API_SECRET

const API = "https://api.sightengine.com/1.0/check.json";
const TIMEOUT_MS = 20000;

class DeepfakeNotConfiguredError extends Error {
  constructor(message) {
    super(message);
    this.name = "DeepfakeNotConfiguredError"; // detect.js checks this name
  }
}

function credentials() {
  const user = process.env.SIGHTENGINE_API_USER;
  const secret = process.env.SIGHTENGINE_API_SECRET;
  if (!user || !secret) {
    throw new DeepfakeNotConfiguredError("SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET are missing in backend/.env.");
  }
  return { user, secret };
}

// If the plan doesn't include the deepfake model, remember it and use genai only from then on
let deepfakeModelAvailable = true;

async function callApi({ buffer, mimetype, url }, models) {
  const { user, secret } = credentials();
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let response;

  if (url) {
    const params = new URLSearchParams({ url, models, api_user: user, api_secret: secret });
    response = await fetch(`${API}?${params}`, { signal });
  } else {
    const form = new FormData();
    form.append("media", new Blob([buffer], { type: mimetype || "image/jpeg" }), "frame.jpg");
    form.append("models", models);
    form.append("api_user", user);
    form.append("api_secret", secret);
    response = await fetch(API, { method: "POST", body: form, signal });
  }

  const data = await response.json().catch(() => null);
  if (!data || data.status !== "success") {
    const err = new Error((data && data.error && data.error.message) || `Sightengine error (HTTP ${response.status})`);
    err.code = data && data.error ? data.error.code : response.status;
    throw err;
  }
  return data;
}

/**
 * Checks one image or video frame.
 * input: { buffer, mimetype } for an upload or frame, or { url } for a public sample image
 * returns { deepfake: 0-1 | null, aiGenerated: 0-1 | null, operations }
 */
async function checkImage(input) {
  let data;
  if (deepfakeModelAvailable) {
    try {
      data = await callApi(input, "deepfake,genai");
    } catch (error) {
      if (error instanceof DeepfakeNotConfiguredError) throw error;
      // Most likely the deepfake model isn't on this plan: try the AI-image model on its own
      data = await callApi(input, "genai");
      deepfakeModelAvailable = false;
      console.warn("Sightengine: deepfake model not available on this plan, using AI-image detection only.", error.message);
    }
  } else {
    data = await callApi(input, "genai");
  }

  const type = data.type || {};
  return {
    deepfake: typeof type.deepfake === "number" ? type.deepfake : null,
    aiGenerated: typeof type.ai_generated === "number" ? type.ai_generated : null,
    operations: data.request ? data.request.operations : null,
  };
}

module.exports = {
  checkImage,
  DeepfakeNotConfiguredError,
  provider: "sightengine",
};
