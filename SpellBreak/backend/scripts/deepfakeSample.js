// SCRUM-55: checks that the Sightengine deepfake scan works, using Sightengine's own sample picture.
//
//   npm run deepfake:sample           checks the sample picture (a few operations of the free 2,000 a month)
//   npm run deepfake:sample -- --video also turns it into a short test video in backend/samples/
//                                      that you can upload on Quick Scam Check (6 frames are checked)
//
// Only the provider's sample is used: never real people's photos or videos.

require("dotenv").config();
const fs = require("fs");
const os = require("os");
const path = require("path");
const sightengine = require("../services/deepfake/sightengine");
const { levelOf, frameScore } = require("../services/deepfake/detect");
const media = require("../services/deepfake/frames");

const SAMPLE_URL = "https://sightengine.com/assets/img/examples/example-fac-1000.jpg";
const OUT_DIR = path.join(__dirname, "..", "samples");
const OUT_FILE = path.join(OUT_DIR, "deepfake-sample.mp4");

const pct = (x) => (typeof x === "number" ? `${Math.round(x * 100)}%` : "not returned");

async function checkPicture() {
  console.log("Checking Sightengine's sample picture:");
  console.log(`  ${SAMPLE_URL}\n`);
  const result = await sightengine.checkImage({ url: SAMPLE_URL });
  const score = frameScore(result);
  console.log(`  Deepfake (face swap) score: ${pct(result.deepfake)}`);
  console.log(`  AI-made picture score:      ${pct(result.aiGenerated)}`);
  console.log(`  SpellBreak level:           ${levelOf(score)}`);
  if (result.operations) console.log(`  Sightengine operations used: ${result.operations}`);
  if (result.deepfake === null) {
    console.log("\n  Note: your Sightengine plan didn't return a deepfake score, so SpellBreak uses the AI-made picture score instead.");
  }
}

async function makeVideo() {
  console.log("\nMaking a 12-second test video from the sample picture...");
  const response = await fetch(SAMPLE_URL);
  if (!response.ok) throw new Error(`Couldn't download the sample picture (HTTP ${response.status}).`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spellbreak-sample-"));
  try {
    const picture = path.join(tmp, "sample.jpg");
    fs.writeFileSync(picture, Buffer.from(await response.arrayBuffer()));
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const { code, stderr } = await media.run([
      "-hide_banner", "-loglevel", "error", "-y",
      "-loop", "1", "-i", picture, "-t", "12",
      "-vf", "scale=640:-2,format=yuv420p", "-r", "10", "-c:v", "libx264", "-movflags", "+faststart",
      OUT_FILE,
    ]);
    if (code !== 0) throw new Error(`ffmpeg couldn't make the video: ${stderr.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`  Saved: ${OUT_FILE}`);
  console.log("  Upload it on Quick Scam Check > Voice or video (logged in as alex.lim@spellbreak.test).");
  console.log("  It has no sound, so only the face scan runs.");
}

(async () => {
  if (!process.env.SIGHTENGINE_API_USER || !process.env.SIGHTENGINE_API_SECRET) {
    console.log("Sightengine isn't set up yet.");
    console.log("1. Make a free account at https://sightengine.com and open the API keys page.");
    console.log("2. Put the two values in backend/.env (never in .env.example or code):");
    console.log("     SIGHTENGINE_API_USER=...");
    console.log("     SIGHTENGINE_API_SECRET=...");
    console.log("3. Run npm run deepfake:sample again.");
    process.exitCode = 1;
    return;
  }
  try {
    await checkPicture();
    if (process.argv.includes("--video")) await makeVideo();
    console.log("\nDone. The deepfake scan is working.");
  } catch (error) {
    console.error(`\nThe check failed: ${error.message}`);
    console.error("Check the two Sightengine values in backend/.env, and that you haven't used up the free plan's daily limit.");
    process.exitCode = 1;
  }
})();
