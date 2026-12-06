// SCRUM-26: turning a customer's saved check into a case for OCBC, and showing the case back to them.
// Pure functions only (no database, no Express), so the rules are easy to test.
//
// The case is built on the SERVER from the check the customer ran, so the risk score, scam type and
// red flags can't be made up in the browser. The customer only chooses which evidence to include.
// Uploaded files are never kept: the case links to the check, which holds the masked text and scores.

// What the customer can choose to include ("result" is always included)
const EVIDENCE_ITEMS = ["result", "message", "links", "deepfake", "note"];

// SpellBreak's scam type -> the category staff see on the triage dashboard and Analytics
const CASE_TYPES = {
  voice_clone_family: "Impersonation",
  voice_clone_bank: "Impersonation",
  deepfake_executive: "Impersonation",
  deepfake_government: "Impersonation",
  deepfake_investment: "Investment",
  ai_phishing_message: "Phishing",
  ecommerce_scam: "E-commerce",
  job_scam: "Job scam",
  fake_friend_code: "Account access",
};

// Where the report was sent from
const SOURCES = {
  website: "Quick Scam Check",
  mobile: "Mobile app, Verify first",
  smart_pause: "Mobile app, Smart Pause",
};

const LEVEL_WORDS = { likely_scam: "Likely scam", some_signs: "Some scam signs", no_common_signs: "No common scam signs" };
const LEVEL_SCORE = { likely_scam: 80, some_signs: 55, no_common_signs: 15 }; // only if the check has no score
const MEDIA_WORDS = { text: "message", image: "screenshot", audio: "voice note", video: "video call" };
const SCAN_WORDS = { high: "strong AI signs", medium: "some AI signs", low: "no strong AI signs" };

function money(n) {
  const v = Number(n);
  return `S$${v.toLocaleString("en-SG", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function when(date) {
  const d = new Date(date);
  return d.toLocaleString("en-SG", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore" });
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * @param check   the customer's check (checkModel.rowToCheck shape)
 * @param options { include: EVIDENCE_ITEMS, note, amount, from: website|mobile|smart_pause, scamName }
 * @returns the data caseModel.createCase saves
 */
function buildCaseFromCheck(check, options = {}) {
  const r = check.result || {};
  const include = new Set(["result", ...(options.include || EVIDENCE_ITEMS)]);
  const level = LEVEL_WORDS[r.level] || "Some scam signs";
  const risk = r.risk && typeof r.risk.score === "number" ? Math.round(r.risk.score) : LEVEL_SCORE[r.level] ?? 55;
  const tricks = r.tricks || [];
  const reasons = (r.risk && r.risk.reasons) || [];
  const media = MEDIA_WORDS[check.media_type] || "message";
  const amount = typeof options.amount === "number" && options.amount > 0 ? options.amount : null;
  const looksLike = options.scamName || (r.level === "no_common_signs" ? "Customer thinks this is a scam" : "Possible scam");

  // Evidence: only what the customer chose, one item per line
  const evidence = [];
  if (include.has("result")) {
    evidence.push(`SpellBreak result: ${level} (risk ${risk}/100)`);
    reasons.forEach((x) => evidence.push(`Why: ${x}`));
    tricks.forEach((t) => evidence.push(`Red flag: ${t.name}${t.quote ? ` – “${t.quote}”` : ""}`));
  }
  if (include.has("message") && check.text) {
    const label = check.media_type === "audio" || check.media_type === "video" ? "What was said" : "What they sent";
    evidence.push(`${label} (card numbers, NRICs and codes hidden): “${clip(check.text, 1500)}”`);
  }
  const ext = r.extracted || {};
  if (include.has("links")) {
    if ((ext.links || []).length) evidence.push(`Links: ${ext.links.join(", ")}`);
    if ((ext.phone_numbers || []).length) evidence.push(`Phone numbers: ${ext.phone_numbers.join(", ")}`);
    if ((ext.bank_accounts || []).length) evidence.push(`Bank accounts: ${ext.bank_accounts.join(", ")}`);
  }
  if (include.has("deepfake") && check.deepfake && check.deepfake.videoLevel && SCAN_WORDS[check.deepfake.videoLevel]) {
    evidence.push(`Deepfake scan: face and picture show ${SCAN_WORDS[check.deepfake.videoLevel]}`);
  }
  if (include.has("note") && options.note) evidence.push(`Customer’s note: ${options.note}`);

  // Red flags for the dashboard (short labels, at most 10)
  const signals = [...new Set([
    ...tricks.map((t) => t.name),
    ...(check.deepfake && check.deepfake.videoLevel === "high" ? ["Deepfake video"] : []),
    ...((r.ai_indicators && r.ai_indicators.ai_generated_signs) || []).length ? ["AI-made content"] : [],
  ])].slice(0, 10).map((s) => clip(s, 60));

  // A short summary the customer can print for a police report, and staff can escalate
  const summary = [
    "Scam report from a SpellBreak check",
    `Checked: ${when(check.created_at)}, a ${media}${check.source ? ` from ${check.source}` : ""}`,
    `Result: ${level}, risk ${risk}/100${options.scamName ? `. Looks like: ${options.scamName}` : ""}`,
    r.claimed_identity ? `Claimed to be: ${r.claimed_identity}` : "",
    r.requested_action ? `Asked for: ${r.requested_action}` : "",
    amount ? `Amount at stake: ${money(amount)}` : "",
    tricks.length ? `Red flags: ${tricks.map((t) => t.name).join(", ")}` : "",
  ].filter(Boolean).join("\n");

  return {
    check_id: check.id,
    scam_type: CASE_TYPES[r.scam_type] || "Other",
    looks_like: clip(looksLike, 150),
    risk_score: Math.max(0, Math.min(100, risk)),
    amount,
    amount_note: amount ? clip(`${money(amount)} at stake`, 150) : "",
    source: SOURCES[options.from] || SOURCES.website,
    evidence: clip(evidence.join("\n"), 4000),
    signals,
    summary: clip(summary, 2000),
  };
}

// ---------- SCRUM-49: a case from a QR the customer reported ----------
const QR_CASES = {
  website: { type: "Phishing", looksLike: "QR code that opens a website" },
  tampered: { type: "Other", looksLike: "Changed or damaged payment QR" },
  reported: { type: "Other", looksLike: "QR paying a reported payee" },
  personal_for_government: { type: "Impersonation", looksLike: "Fake government fine QR" },
  personal_for_charity: { type: "Other", looksLike: "Fake charity QR" },
  personal_for_shop: { type: "E-commerce", looksLike: "Seller QR paying a personal account" },
};
const QR_RISK = { stop: 90, pause: 80, gentle: 55 };

/**
 * @param qrCheck  the saved QR check (QrChecks row)
 * @param qr       parseQr(qrCheck.payload)
 * @param verdict  assessQr result
 * @param purposeLabel what the customer said it was for, e.g. "Government fine"
 */
function buildCaseFromQr(qrCheck, qr, verdict, purposeLabel) {
  const kind = QR_CASES[verdict.code] || { type: "Other", looksLike: "Suspicious payment QR" };
  const amount = qrCheck.amount && qrCheck.amount > 0 ? Number(qrCheck.amount) : null;
  const pays =
    qr.kind === "paynow"
      ? `${qr.payeeType === "uen" ? "Registered business" : "Personal account"}, ${qrCheck.payee_account}${qr.name ? ` (${qr.name})` : ""}`
      : qr.kind === "website"
        ? `Opens a website: ${qr.url}`
        : "Couldn’t tell who it pays";

  const evidence = [
    `The QR ${qr.kind === "website" ? "opens" : "pays"}: ${pays.replace(/^Opens a website: /, "")}`,
    amount ? `Amount on the QR: ${money(amount)}` : "",
    qr.reference ? `Reference on the QR: ${qr.reference}` : "",
    purposeLabel ? `Customer said it was for: ${purposeLabel}` : "",
    `SpellBreak: ${verdict.title}. ${verdict.detail}`.trim(),
  ].filter(Boolean);

  const signals = [
    "QR code",
    qr.payeeType === "mobile" ? "Personal account" : "",
    /^personal_for_/.test(verdict.code) ? "Purpose mismatch" : "",
    verdict.code === "website" ? "Website QR" : "",
    verdict.code === "reported" ? "Reported payee" : "",
    verdict.code === "tampered" ? "Changed QR" : "",
  ].filter(Boolean);

  const summary = [
    "Scam report from a SpellBreak QR check",
    `Scanned: ${when(qrCheck.created_at)}`,
    `The QR ${qr.kind === "website" ? "opens" : "pays"}: ${pays.replace(/^Opens a website: /, "")}`,
    purposeLabel ? `Customer said it was for: ${purposeLabel}` : "",
    amount ? `Amount: ${money(amount)}` : "",
    `SpellBreak: ${verdict.title}`,
  ].filter(Boolean).join("\n");

  return {
    check_id: null,
    scam_type: kind.type,
    looks_like: kind.looksLike,
    risk_score: QR_RISK[verdict.verdict] || 40,
    amount,
    amount_note: amount ? `${money(amount)} by QR` : "",
    source: "Mobile app, QR check",
    evidence: clip(evidence.join("\n"), 4000),
    signals,
    summary: clip(summary, 2000),
  };
}

// The case status in the customer's words (staff see the dashboard labels instead)
function customerStatus(status, resolution) {
  if (status === "closed") return resolution === "scam" ? "Closed: OCBC confirmed it was a scam" : "Closed: OCBC found it was not a scam";
  if (status === "escalated") return "Passed to a senior reviewer";
  if (status === "in_review") return "OCBC is looking into it";
  return "Sent to OCBC, waiting for review";
}

const TRANSFER_CHOICES = {
  verified: "You chose to verify first",
  cancelled: "You cancelled the transfer",
  reported: "You cancelled the transfer and reported it",
  proceeded: "You went ahead with the transfer",
};
const STAFF_STEPS = {
  contact: { text: "OCBC started looking into your report" },
  escalate: { text: "Passed to a senior reviewer" },
  mark_scam: { text: "OCBC confirmed it was a scam", tone: "bad" },
  release: { text: "OCBC found it was not a scam", tone: "good" },
};

/**
 * What happened, oldest first, for the customer. Staff notes are internal, so they aren't shown.
 * @param sources { check_at, media_type, risk_level, paused_at, user_action, resolved_at, transfer_amount, payee_name }
 * @param events  CaseEvents rows (event_type, details JSON, created_at)
 */
function customerTimeline(sources = {}, events = []) {
  const items = [];
  if (sources.paused_at) {
    items.push({ at: sources.paused_at, text: `Smart Pause paused your ${money(sources.transfer_amount)} transfer to ${sources.payee_name}` });
  }
  if (sources.check_at) {
    const level = { high: "Likely scam", medium: "Some scam signs", low: "No common scam signs" }[sources.risk_level];
    items.push({
      at: sources.check_at,
      text: `You checked a ${MEDIA_WORDS[sources.media_type] || "message"} with SpellBreak${level ? `: ${level}` : ""}`,
      tone: sources.risk_level === "high" ? "bad" : undefined,
    });
  }
  if (sources.user_action && TRANSFER_CHOICES[sources.user_action]) {
    items.push({
      at: sources.resolved_at || sources.paused_at,
      text: TRANSFER_CHOICES[sources.user_action],
      tone: sources.user_action === "proceeded" ? undefined : "good",
    });
  }
  events.forEach((e) => {
    let details = {};
    try {
      details = JSON.parse(e.details || "{}") || {};
    } catch (error) {
      details = {};
    }
    if (e.event_type === "created") items.push({ at: e.created_at, text: "Report sent to the OCBC triage team" });
    else if (STAFF_STEPS[details.action]) items.push({ at: e.created_at, ...STAFF_STEPS[details.action] });
  });
  return items.filter((i) => i.at).sort((a, b) => new Date(a.at) - new Date(b.at));
}

module.exports = {
  EVIDENCE_ITEMS,
  CASE_TYPES,
  SOURCES,
  buildCaseFromCheck,
  buildCaseFromQr,
  customerStatus,
  customerTimeline,
};
