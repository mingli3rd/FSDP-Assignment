// SCRUM-35: pulls what the AI needs out of an uploaded video or voice note, using ffmpeg.
//   probe(file)          -> { duration (seconds), hasVideo, hasAudio }
//   extractFrames(file)  -> [{ position, buffer, mimetype }]  evenly spaced JPEG frames
//   extractAudio(file)   -> path of a small mono MP3 for Whisper
// ffmpeg comes from the ffmpeg-static package (npm install), so nobody has to install it by hand.
// Files are only ever written to a temporary folder that the controller deletes afterwards.

const { spawn } = require("child_process");
const path = require("path");

let FFMPEG = "ffmpeg";
try {
  FFMPEG = require("ffmpeg-static") || "ffmpeg"; // the bundled binary
} catch (error) {
  // not installed: fall back to an ffmpeg on the PATH
}

const FRAME_COUNT = 6; // 6 frames x ~5 operations = ~30 Sightengine operations per new video
const FRAME_WIDTH = 480;
const RUN_TIMEOUT_MS = 30000;

// Runs ffmpeg and collects its output. Resolves { code, stdout (Buffer), stderr (string) }.
function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args, { windowsHide: true });
    const out = [];
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), RUN_TIMEOUT_MS);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e.code === "ENOENT" ? new Error("ffmpeg isn't installed. Run npm install in SpellBreak/backend.") : e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: err });
    });
  });
}

// ffmpeg prints the file's details when given an input and no output
async function probe(file) {
  const { stderr } = await run(["-hide_banner", "-i", file]);
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
  return {
    duration,
    hasVideo: /Stream #\d+:\d+.*: Video:/.test(stderr) && !/Video: (mjpeg|png).*attached pic/.test(stderr),
    hasAudio: /Stream #\d+:\d+.*: Audio:/.test(stderr),
  };
}

// Frames spread evenly across the video (middle of each slice), so a fake in any part gets seen
async function extractFrames(file, { duration, count = FRAME_COUNT } = {}) {
  const length = duration || (await probe(file)).duration || 0;
  const n = length > 0 ? Math.max(1, Math.min(count, Math.ceil(length))) : 1;
  const frames = [];
  for (let i = 0; i < n; i += 1) {
    const at = length > 0 ? (length * (i + 0.5)) / n : 0;
    const { code, stdout } = await run([
      "-hide_banner", "-loglevel", "error",
      "-ss", at.toFixed(2), "-i", file,
      "-frames:v", "1", "-vf", `scale=${FRAME_WIDTH}:-2`, "-q:v", "4",
      "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
    ]);
    if (code === 0 && stdout.length) frames.push({ position: Math.round(at * 10) / 10, buffer: stdout, mimetype: "image/jpeg" });
  }
  return frames;
}

// Small mono MP3 next to the input, for Whisper (speech-to-text)
async function extractAudio(file) {
  const out = path.join(path.dirname(file), "audio.mp3");
  const { code } = await run(["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", out]);
  return code === 0 ? out : null;
}

module.exports = {
  FRAME_COUNT,
  run,
  probe,
  extractFrames,
  extractAudio,
};
