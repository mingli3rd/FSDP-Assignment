// Deepfake video-call check for the Quick Scam Check "Voice or video" tab.
//   - The sample call (below) is a hard-coded demo, labelled as one on screen.
//   - The customer's own recording uses the real scan: POST /api/checks/media (SCRUM-35, SCRUM-55),
//     drawn by startScanProgress() and realScanHtml() at the end of this file.
//
// Original demo notes:
// Scenario: a deepfake "boss" (David) on a WhatsApp video call asks for an urgent
// S$4,800 vendor payment. Same story as the mobile demo (port 4000, E2-E5).
//
// Hard-coded until the deepfake scan service connects in Sprint 2 (SCRUM-55).
// The video frames are drawn shapes, not a real person.
// Load AFTER app.js and risk.js (uses icon, escapeHtml, verdictHtml, meterHtml, renderOllieTips).

const DEEPFAKE_RESULT = {
  ollieTip: "This looks like a deepfake of your boss. Hang up and call David on the number saved in your phone before you pay anything.",
  // strength = how strong the signs are (bar length). Shown as words, not percentages.
  scan: [
    { name: "Face", icon: "video", level: "scam", label: "Strong AI signs", strength: 92 },
    { name: "Voice", icon: "mic", level: "scam", label: "Likely cloned", strength: 86 },
    { name: "Lip sync", icon: "play", level: "signs", label: "Out of sync 3 times", strength: 64 },
  ],
  moments: [
    { time: "0:07", kind: "edge", text: "Edges of the face blur when he turns his head" },
    { time: "0:15", kind: "lips", text: "Lips don’t match the words for about half a second" },
    { time: "0:22", kind: "eyes", text: "Doesn’t blink for over 20 seconds" },
    { time: "0:31", kind: "light", text: "Light on his face doesn’t match the room" },
  ],
  voiceSigns: [
    "Flat tone with no breathing pauses",
    "“Keep this between us” is repeated in exactly the same tone",
    "Completely silent background, unlike a real meeting room",
  ],
  transcript: "“Alex, it’s David. I’m stuck in a board meeting in Hong Kong and my corporate card is blocked. Please pay Apex Trading S$4,800 now, before 5pm, and I’ll pay you back tomorrow. Keep this between us for now.”",
  tricks: [
    { name: "Urgency", quote: "“now, before 5pm”" },
    { name: "Secrecy", quote: "“Keep this between us”" },
    { name: "Unusual payment", quote: "“pay Apex Trading… I’ll pay you back tomorrow”" },
    { name: "Avoids checks", quote: "“stuck in a board meeting”" },
  ],
};

// The steps SpellBreak's agents run on a video, shown live so the demo explains the multi-agent design
const SCAN_STEPS = [
  "Pulling key frames from the video",
  "Face agent: checking for an AI-made face",
  "Voice agent: checking for a cloned voice",
  "Text agent: reading what was said",
  "Explainer: combining the findings",
];

// Stylised video frame (no real person). kind marks where the scan found a problem.
function frameSvg(kind) {
  const boxes = {
    edge: '<rect x="58" y="40" width="44" height="28" rx="4"/>',
    lips: '<rect x="69" y="44" width="22" height="13" rx="4"/>',
    eyes: '<rect x="63" y="27" width="34" height="13" rx="4"/>',
    light: '<rect x="61" y="15" width="38" height="46" rx="6"/>',
  };
  const glow = kind === "light" ? '<path d="M80 17 a19 23 0 0 1 0 46 Z" fill="#f5a524" opacity="0.35"/>' : "";
  const box = boxes[kind] ? `<g fill="none" stroke="#ff4d5a" stroke-width="2" stroke-dasharray="4 3">${boxes[kind]}</g>` : "";
  return `<svg viewBox="0 0 160 90" aria-hidden="true">
    <rect width="160" height="90" fill="#2a303b"/>
    <rect x="0" y="0" width="160" height="58" fill="#343b48"/>
    <rect x="18" y="12" width="34" height="26" rx="2" fill="#3e4656"/>
    <path d="M44 90 C46 70 60 64 80 64 C100 64 114 70 116 90 Z" fill="#596173"/>
    <ellipse cx="80" cy="40" rx="17" ry="22" fill="#8a909c"/>
    ${glow}
    <path d="M63 34 Q80 14 97 34 Q96 20 80 17 Q64 20 63 34 Z" fill="#4a4f5a"/>
    ${box}
  </svg>`;
}

// Thumbnail for the sample recording card
function sampleThumbHtml() {
  return `${frameSvg("none")}<span class="play">${icon("play")}</span><span class="duration num">0:42</span>`;
}

// Shows each agent step ticking off inside `area`, then calls onDone()
function runDeepfakeScan(area, onDone) {
  area.innerHTML = `
    <div data-ollie>Checking the video call. This takes a few seconds.</div>
    <div class="scan-progress" aria-live="polite"><ul>${SCAN_STEPS.map((step) => `<li><span class="dot"></span>${step}</li>`).join("")}</ul></div>`;
  renderOllieTips();
  const items = area.querySelectorAll(".scan-progress li");
  const stepMs = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 250 : 650;
  let i = 0;
  const tick = () => {
    if (i > 0) items[i - 1].className = "done";
    if (i === items.length) return setTimeout(onDone, 350);
    items[i].className = "active";
    i += 1;
    setTimeout(tick, stepMs);
  };
  tick();
}

// The full deepfake result, using the same verdict + meter as every other check
function deepfakeResultHtml() {
  const r = DEEPFAKE_RESULT;
  return `
    <div data-ollie>${escapeHtml(r.ollieTip)}</div>
    <div class="result-main">
      <div class="verdict scam">
        <span class="v-icon">${icon("x")}</span>
        <div><div class="v-title">${LEVELS.scam.label}</div><div class="v-sub">Deepfake video call</div></div>
      </div>
      ${meterHtml("scam")}

      <p class="section-label">What the deepfake scan found</p>
      <div class="scan-rows">
        ${r.scan.map((row) => `
          <div class="scan-row">
            <div class="scan-top"><span class="scan-name">${icon(row.icon)}${row.name}</span><span class="badge ${row.level}">${row.label}</span></div>
            <div class="scan-bar"><i class="${row.level}" style="width:${row.strength}%"></i></div>
          </div>`).join("")}
      </div>

      <p class="section-label">Moments flagged in the video</p>
      <div class="frames">
        ${r.moments.map((m) => `
          <figure class="frame">
            <div class="frame-img">${frameSvg(m.kind)}<span class="stamp num">${m.time}</span></div>
            <figcaption>${m.text}</figcaption>
          </figure>`).join("")}
      </div>

      <p class="section-label">Voice</p>
      <ul class="voice-signs">${r.voiceSigns.map((v) => `<li>${icon("mic")}<span>${v}</span></li>`).join("")}</ul>

      <p class="section-label">What “David” said</p>
      <blockquote class="said">${r.transcript}</blockquote>
      <ol class="tricks">${r.tricks.map((t) => `<li><div><strong>${t.name}</strong><span>${t.quote}</span></div></li>`).join("")}</ol>

      <p class="section-label">Safe actions</p>
      <div class="safe-actions">
        <a class="btn btn-primary" href="verify.html?who=boss">${icon("phone")}<span>Call David on his saved number</span></a>
        <a class="btn btn-secondary" href="report.html">${icon("report")}<span>Report it</span></a>
      </div>
      <p class="demo-note">${icon("info")}<span>Demo result. The live deepfake scan connects in Sprint 2.</span></p>
    </div>`;
}

// =====================================================================
// Real scan of the customer's own recording (SCRUM-35, SCRUM-55)
// =====================================================================

// The steps tick by while the server works, then wait on the last one until the answer arrives
function startScanProgress(area, isVideo) {
  const steps = isVideo
    ? SCAN_STEPS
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
