// Quick Scam Check, "Voice or video" tab: the real check of the customer's own recording
// (POST /api/checks/media, SCRUM-35 + SCRUM-55). Shows progress while the server works,
// then the result: verdict, reasons, what each check found, the frames checked and the transcript.

// What the server does with a video, shown while the customer waits
const VIDEO_STEPS = [
  "Taking key frames and the sound from the video",
  "Face check: looking for face swaps and AI-made pictures",
  "Voice agent: writing down what was said",
  "Text agent: reading what was said",
  "Explainer: combining the findings",
];

// The steps tick by while the server works, then wait on the last one until the answer arrives
function startScanProgress(area, isVideo) {
  const steps = isVideo
    ? VIDEO_STEPS
    : ["Reading the voice note", "Voice agent: writing down what was said", "Text agent: reading what was said", "Explainer: combining the findings"];
  area.innerHTML = `
    <div data-ollie>Checking your ${isVideo ? "video" : "voice note"}. This takes about ${isVideo ? "15" : "10"} seconds.</div>
    <div class="scan-progress" aria-live="polite"><ul>${steps.map((step) => `<li><span class="dot"></span>${escapeHtml(step)}</li>`).join("")}</ul></div>`;
  renderOllieTips();
  const items = area.querySelectorAll(".scan-progress li");
  let i = 0;
  items[0].className = "active";
  const timer = setInterval(() => {
    if (i >= items.length - 1) return; // hold on the last step until the server answers
    items[i].className = "done";
    i += 1;
    items[i].className = "active";
  }, 2500);
  return {
    stop() {
      clearInterval(timer);
      items.forEach((li) => (li.className = "done"));
    },
  };
}

const SCAN_WORDS = {
  high: { text: "Strong AI signs", cls: "scam" },
  medium: { text: "Some AI signs", cls: "signs" },
  low: { text: "No strong AI signs", cls: "clear" },
  couldnt_check: { text: "Couldn't check", cls: "neutral" },
};

const SCAM_TYPE_LABELS = {
  voice_clone_family: "Cloned voice of a family member",
  voice_clone_bank: "AI voice pretending to be a bank",
  deepfake_executive: "Deepfake boss or manager",
  deepfake_government: "Deepfake police or government officer",
  deepfake_investment: "Deepfake investment pitch",
  ai_phishing_message: "AI-written scam message",
  ai_generated_image: "AI-made picture",
  ecommerce_scam: "Online shopping scam",
  job_scam: "Job scam",
  other: "Scam call or video",
};

function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * data: the API reply { final, deepfake, transcript, notes, saved }
 * tip:  Ollie's tip for this result (scam-check.js tipFromResult)
 */
function realScanHtml(data, tip) {
  const final = data.final;
  const scan = data.deepfake || {};
  const levelKey = { likely_scam: "scam", some_signs: "signs", no_common_signs: "clear" }[final.level];
  const level = LEVELS[levelKey];
  const isVideo = (scan.frames || []).length > 0;
  // A face scan with AI signs names the deepfake, even if the words alone looked like another scam type
  const faceFlagged = isVideo && (scan.videoLevel === "high" || scan.videoLevel === "medium");
  const subtitle =
    levelKey === "clear"
      ? isVideo ? "Video checked" : "Voice note checked"
      : faceFlagged && !/^(deepfake|voice_clone)/.test(final.scam_type || "")
        ? "Possible deepfake video call"
        : SCAM_TYPE_LABELS[final.scam_type] || "Scam call or video";

  // What each check found (no percentages shown to customers, only words and a bar)
  const row = (name, iconName, levelName, score, extra = "") => {
    const w = SCAN_WORDS[levelName] || SCAN_WORDS.couldnt_check;
    const width = typeof score === "number" ? Math.max(4, Math.round(score * 100)) : 0;
    return `<div class="scan-row">
      <div class="scan-top"><span class="scan-name">${icon(iconName)}${name}</span><span class="badge ${w.cls}">${extra || w.text}</span></div>
      <div class="scan-bar"><i class="${w.cls}" style="width:${width}%"></i></div>
    </div>`;
  };
  const nTricks = (final.tricks || []).length;
  const saidLevel = final.level === "likely_scam" ? "high" : final.level === "some_signs" ? "medium" : "low";
  const rows = [
    isVideo ? row("Face and picture", "video", scan.videoLevel, scan.videoScore) : "",
    row("Voice", "mic", scan.voiceLevel, scan.voiceScore, scan.voiceLevel === "couldnt_check" ? "Voice clone check coming soon" : ""),
    data.transcript
      ? row("What was said", "text", saidLevel, { high: 0.9, medium: 0.55, low: 0.15 }[saidLevel], nTricks ? `${nTricks} scam ${nTricks === 1 ? "trick" : "tricks"}` : "No scam tricks")
      : "",
  ].join("");

  // Frames: in time order, the suspicious ones marked
  const frames = (scan.frames || [])
    .map((f) => {
      const w = SCAN_WORDS[f.level] || SCAN_WORDS.couldnt_check;
      return `<figure class="frame ${f.level === "high" ? "flagged" : ""}">
        <div class="frame-img"><img src="${f.image}" alt="Frame at ${formatTime(f.position)}" loading="lazy" /><span class="stamp num">${formatTime(f.position)}</span></div>
        <figcaption><span class="badge ${w.cls}">${w.text}</span></figcaption>
      </figure>`;
    })
    .join("");

  const reasons = (final.risk && final.risk.reasons) || [];
  const tricks = (final.tricks || [])
    .map((t) => `<li><div><strong>${escapeHtml(t.name)}</strong>${t.quote ? `<span>“${escapeHtml(t.quote)}”</span>` : ""}</div></li>`)
    .join("");

  const actions = (final.safe_actions || [])
    .map((a, i) => `<button type="button" class="btn ${i === 0 && levelKey !== "clear" ? "btn-primary" : "btn-secondary"}" data-action="${escapeHtml(a)}">${icon(safeActionIcon(a))}<span>${escapeHtml(a)}</span></button>`)
    .join("");

  const provider = scan.provider === "mock" ? "Test mode: the deepfake scores are not real." : scan.provider === "sightengine" ? "Deepfake scan by Sightengine." : "";
  // The voice row already says the voice clone check is coming, so that note isn't repeated
  const notes = [...(data.notes || []).filter((n) => !/^Voice deepfake check/.test(n)), provider, data.saved ? "Saved to your history. Only the scores and the masked transcript are kept, never the recording." : ""].filter(Boolean);

  return `
    <div data-ollie>${escapeHtml(tip)}</div>
    <div class="result-main">
      <div class="verdict ${level.key}">
        <span class="v-icon">${icon(level.icon)}</span>
        <div><div class="v-title">${level.label}</div><div class="v-sub">${escapeHtml(subtitle)}</div></div>
      </div>
      ${meterHtml(level.key)}

      ${reasons.length ? `<p class="section-label">${levelKey === "clear" ? "What SpellBreak checked" : "Why SpellBreak flagged this"}</p>
        <ul class="why ${level.key}">${reasons.map((x) => `<li>${icon(levelKey === "clear" ? "check" : "alert")}<span>${escapeHtml(x)}</span></li>`).join("")}</ul>` : ""}

      <p class="section-label">What the scan found</p>
      <div class="scan-rows">${rows}</div>

      ${frames ? `<p class="section-label">Frames checked</p><div class="frames">${frames}</div>` : ""}

      ${data.transcript ? `<p class="section-label">What was said</p><blockquote class="said">${escapeHtml(data.transcript)}</blockquote>` : ""}
      ${tricks ? `<ol class="tricks">${tricks}</ol>` : ""}

      <p class="section-label">Safe actions</p>
      <div class="safe-actions">${actions}</div>
      ${notes.map((n) => `<p class="demo-note">${icon("info")}<span>${escapeHtml(n)}</span></p>`).join("")}
    </div>`;
}
