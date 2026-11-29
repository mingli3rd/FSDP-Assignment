const multer = require("multer");

// SCRUM-35: video calls and voice notes for the deepfake scan.
// Kept in memory, written to a temporary folder only while ffmpeg reads it, then deleted.
const ALLOWED = [
  "video/mp4", "video/quicktime", "video/webm", "video/x-m4v",
  "audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg",
];
const MAX_MB = 25;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Only MP4, MOV or WEBM videos, or MP3, M4A or WAV voice notes, can be checked."));
  },
});

// The form field for the file must be called "file"
function uploadCheckMedia(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();
    const message = err.code === "LIMIT_FILE_SIZE" ? `Recordings must be ${MAX_MB} MB or smaller.` : err.message;
    return res.status(400).json({ error: message });
  });
}

module.exports = {
  uploadCheckMedia,
};
