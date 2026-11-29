// P7 Reports (SCRUM-26)
//   report.html               your reports, and recent flagged checks you can report
//   report.html?check=41      a new report from that check: choose what to include, then send
//   report.html?case=31       one report: status in plain words, what happened, and a summary to print
// The server builds each case from the saved check (POST /api/cases/from-check), so the risk score,
// scam type and red flags can't be changed here. Only what the customer ticks is sent.

const view = document.getElementById("reportView");
const params = new URLSearchParams(location.search);

const LEVELS = {
  likely_scam: { cls: "scam", text: "Likely scam" },
  some_signs: { cls: "signs", text: "Some scam signs" },
  no_common_signs: { cls: "clear", text: "No common scam signs" },
};
const MEDIA = { text: "Message", image: "Screenshot", audio: "Voice note", video: "Video call" };
const SCAN_WORDS = { high: "Strong AI signs", medium: "Some AI signs", low: "No strong AI signs" };

async function api(path, options = {}) {
  try {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      credentials: "include",
      ...options,
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 0, data: { error: "Couldn’t reach SpellBreak. Check that the server is running." } };
  }
}

const money = (n) => `S$${Number(n).toLocaleString("en-SG", { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
const when = (iso) => new Date(iso).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
// "Message from SMS", or just "Video call" when the source says the same thing
const whatFrom = (c) => {
  const media = MEDIA[c.media_type] || "Message";
  return c.source && c.source.toLowerCase() !== media.toLowerCase() ? `${media} from ${c.source}` : media;
};
const clip = (text, max) => (text && text.length > max ? `${text.slice(0, max - 1)}…` : text || "");

function setTitle(title, intro, crumb) {
  document.getElementById("pageTitle").textContent = title;
  document.getElementById("pageIntro").textContent = intro;
  const strong = document.querySelector(".crumbs strong");
  if (strong) strong.textContent = crumb || title;
  document.title = `${crumb || title} - SpellBreak`;
}

function showProblem(r, fallback) {
  if (r.status === 401) {
    view.innerHTML = `<div class="panel"><div data-ollie>Log in to report a scam and follow your reports.</div><p style="margin-top:14px"><a class="btn btn-primary" href="login.html">Log in</a></p></div>`;
  } else {
    view.innerHTML = `<div class="panel"><div data-ollie>${escapeHtml(r.data.error || fallback)}</div><p style="margin-top:14px"><a class="btn btn-secondary" href="report.html">Back to your reports</a></p></div>`;
  }
  renderOllieTips();
}

// ---------- Your reports ----------
async function showList() {
  const [cases, checks] = await Promise.all([api("/api/cases/mine"), api("/api/checks/mine")]);
  if (!cases.ok) return showProblem(cases, "Couldn’t load your reports.");
  const reported = new Set(cases.data.map((c) => c.checkId).filter(Boolean));
  const flagged = (checks.ok ? checks.data : []).filter((c) => c.result.level !== "no_common_signs" && !reported.has(c.id)).slice(0, 5);

  const caseRows = cases.data.length
    ? cases.data
        .map((c) => `<a class="list-row report-row" href="report.html?case=${c.id}">
          <span class="icon-tile" data-icon="report"></span>
          <span class="grow"><span class="title">${escapeHtml(c.looksLike || "Scam report")}</span>
            <span class="meta"><span class="num">${escapeHtml(c.ref)}</span>, sent ${escapeHtml(when(c.createdAt))}${c.amount ? `, ${escapeHtml(money(c.amount))} at stake` : ""}</span></span>
          <span class="badge ${c.status === "closed" ? "neutral" : "info"}">${escapeHtml(c.statusText)}</span></a>`)
        .join("")
    : `<p class="muted">You haven’t reported anything yet.</p>`;

  const checkRows = flagged.length
    ? flagged
        .map((c) => {
          const level = LEVELS[c.result.level] || LEVELS.some_signs;
          return `<a class="list-row report-row" href="report.html?check=${c.id}">
            <span class="grow"><span class="title">${escapeHtml(whatFrom(c))}</span>
              <span class="meta">${escapeHtml(when(c.created_at))}${c.text ? `: “${escapeHtml(clip(c.text, 70))}”` : ""}</span></span>
            <span class="badge ${level.cls}">${level.text}</span></a>`;
        })
        .join("")
    : `<p class="muted">Nothing flagged to report. <a href="scam-check.html">Run a Quick Scam Check</a> on anything that worries you.</p>`;

  view.innerHTML = `
    <div class="grid-main-side">
      <section class="panel" aria-labelledby="mineTitle">
        <div class="panel-head"><h2 id="mineTitle">Your reports</h2><span class="small muted">${cases.data.length}</span></div>
        <div class="report-list">${caseRows}</div>
      </section>
      <aside class="stack">
        <section class="panel" aria-labelledby="newTitle">
          <h2 id="newTitle">Report a recent check</h2>
          <p class="muted small" style="margin:4px 0 8px">Flagged checks you haven’t reported yet.</p>
          <div class="report-list">${checkRows}</div>
        </section>
      </aside>
    </div>`;
  renderIcons(view);
}

// ---------- A new report from a check ----------
async function showDraft(checkId) {
  const [checkRes, cases, types] = await Promise.all([api(`/api/checks/${checkId}`), api("/api/cases/mine"), api("/api/scam-types")]);
  if (!checkRes.ok) return showProblem(checkRes, checkRes.status === 404 ? "We couldn’t find that check in your history." : "Couldn’t load this check.");
  const done = cases.ok && cases.data.find((c) => c.checkId === Number(checkId));
  if (done) return location.replace(`report.html?case=${done.id}`); // already reported

  const check = checkRes.data;
  const r = check.result;
  const level = LEVELS[r.level] || LEVELS.some_signs;
  const code = r.matched_type ? r.matched_type.code : r.scam_type;
  const type = types.ok ? types.data.find((t) => t.code === code) : null;
  const tricks = r.tricks || [];
  const ext = r.extracted || {};
  const links = [...(ext.links || []), ...(ext.phone_numbers || []), ...(ext.bank_accounts || [])];
  setTitle("New report", "Choose what to send to OCBC. Card numbers, NRICs and codes were already hidden when you ran the check.", "New report");

  const row = (key, iconName, title, meta, opts = {}) => `
    <label class="list-row ev"><input type="checkbox" data-item="${key}" ${opts.locked ? "checked disabled" : "checked"} />
      <span class="icon-tile" data-icon="${iconName}"></span>
      <span class="grow"><span class="title">${escapeHtml(title)}</span><span class="meta">${escapeHtml(meta)}</span></span>
      ${opts.badge || ""}</label>`;
  const rows = [
    row("result", "scan", "SpellBreak result and red flags", `${level.text}, risk ${r.risk && r.risk.score !== null ? r.risk.score : "?"}/100, ${tricks.length} red ${tricks.length === 1 ? "flag" : "flags"}`, { locked: true, badge: `<span class="badge plain ${level.cls}">Always sent</span>` }),
    check.text ? row("message", check.media_type === "image" ? "image" : "chat", check.media_type === "audio" || check.media_type === "video" ? "What was said" : "What they sent", clip(check.text, 120)) : "",
    links.length ? row("links", "pin", "Links, numbers and accounts found", clip(links.join(", "), 120)) : "",
    check.deepfake && SCAN_WORDS[check.deepfake.videoLevel] ? row("deepfake", "video", "Deepfake scan", `Face and picture: ${SCAN_WORDS[check.deepfake.videoLevel]}`) : "",
  ].join("");

  view.innerHTML = `
    <div class="grid-main-side">
      <div class="stack">
        <section class="panel case-head" aria-labelledby="draftTitle">
          <div class="panel-head"><h2 id="draftTitle">${escapeHtml(type ? type.name : "Possible scam")}</h2><span class="badge ${level.cls}">${level.text}</span></div>
          <dl class="facts">
            <div><dt>Checked</dt><dd>${escapeHtml(when(check.created_at))}</dd></div>
            <div><dt>What</dt><dd>${escapeHtml(whatFrom(check))}</dd></div>
            ${r.claimed_identity ? `<div><dt>Claimed to be</dt><dd>${escapeHtml(r.claimed_identity)}</dd></div>` : ""}
            ${r.requested_action ? `<div><dt>Asked for</dt><dd>${escapeHtml(r.requested_action)}</dd></div>` : ""}
          </dl>
        </section>
        <form class="panel" id="draftForm" aria-labelledby="evTitle" novalidate>
          <div class="panel-head"><h2 id="evTitle">What to send</h2><span class="small muted" id="evCount"></span></div>
          <div class="evidence" id="evidence">${rows}</div>
          <div class="report-fields">
            <div class="field">
              <label for="amount">Money at stake <span class="muted">(optional)</span></label>
              <input class="input num" id="amount" inputmode="decimal" placeholder="e.g. 4800" autocomplete="off" />
            </div>
            <div class="field">
              <label for="note">Anything else OCBC should know? <span class="muted">(optional)</span></label>
              <textarea class="textarea textarea-short" id="note" maxlength="1000" placeholder="e.g. They called from a number I didn’t know and said not to tell anyone."></textarea>
            </div>
          </div>
          <div class="safe-actions">
            <button type="submit" class="btn btn-primary" id="sendCase">${icon("send")}<span>Send to OCBC</span></button>
            <a class="btn btn-secondary" href="report.html">Cancel</a>
          </div>
        </form>
      </div>
      <aside class="stack">
        <div data-ollie>Only what you tick is sent. OCBC’s triage team reviews every report, and you can follow it here.</div>
        <section class="panel" aria-labelledby="nextTitle">
          <h2 id="nextTitle">What happens next</h2>
          <ol class="next-steps">
            <li>OCBC’s triage team reviews your report.</li>
            <li>They may contact you, or pass it to a senior reviewer.</li>
            <li>You’ll see the outcome here, with a summary you can give the police.</li>
          </ol>
        </section>
      </aside>
    </div>`;
  renderIcons(view);
  renderOllieTips();

  const boxes = [...view.querySelectorAll("[data-item]")];
  const count = () => (document.getElementById("evCount").textContent = `${boxes.filter((b) => b.checked).length} of ${boxes.length} items`);
  boxes.forEach((b) => b.addEventListener("change", count));
  count();

  document.getElementById("draftForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amountText = document.getElementById("amount").value.replace(/[^0-9.]/g, "");
    const amount = amountText ? Number(amountText) : null;
    if (amountText && !(amount >= 0)) return showToast("Enter the amount as a number, e.g. 4800", "error");
    const note = document.getElementById("note").value.trim();
    const include = boxes.filter((b) => b.checked).map((b) => b.dataset.item);
    if (note) include.push("note");

    const button = document.getElementById("sendCase");
    button.disabled = true;
    const r2 = await api("/api/cases/from-check", { method: "POST", body: { check_id: Number(checkId), include, note, amount, from: "website" } });
    if (!r2.ok) {
      button.disabled = false;
      return showToast(r2.status === 401 ? "Log in as a customer to send this report." : r2.data.error || "Couldn’t send your report. Please try again.", "error");
    }
    sessionStorage.setItem("sb-report-sent", r2.data.ref);
    location.replace(`report.html?case=${r2.data.id}`);
  });
}

// ---------- One report ----------
async function showCase(caseId) {
  const res = await api(`/api/cases/${caseId}`);
  if (!res.ok) return showProblem(res, res.status === 404 ? "We couldn’t find that report." : "Couldn’t load this report.");
  const c = res.data.case;
  const timeline = res.data.timeline || [];
  setTitle(c.ref, "Your report to OCBC. You can print the summary for a police report.", c.ref);

  const justSent = sessionStorage.getItem("sb-report-sent") === c.ref;
  sessionStorage.removeItem("sb-report-sent");
  const evidence = (c.evidence || "").split("\n").filter(Boolean);

  view.innerHTML = `
    <div class="grid-main-side">
      <div class="stack">
        <section class="panel case-head" aria-labelledby="caseTitle">
          <div class="panel-head"><h2 id="caseTitle">${escapeHtml(c.looksLike || "Scam report")}</h2><span class="badge ${c.status === "closed" ? "neutral" : "info"}">${escapeHtml(c.statusText)}</span></div>
          <dl class="facts">
            <div><dt>Case</dt><dd class="num">${escapeHtml(c.ref)}</dd></div>
            <div><dt>Sent</dt><dd>${escapeHtml(when(c.createdAt))}</dd></div>
            <div><dt>Risk</dt><dd class="num">${c.risk}/100</dd></div>
            <div><dt>Money at stake</dt><dd class="num">${c.amount ? escapeHtml(money(c.amount)) : `<span class="muted">Not given</span>`}</dd></div>
          </dl>
        </section>
        <section class="panel" aria-labelledby="sumTitle">
          <div class="panel-head"><h2 id="sumTitle">Summary for a police report</h2></div>
          <pre class="case-summary" id="caseSummary">${escapeHtml(`${c.summary}\nOCBC case: ${c.ref}`)}</pre>
          <div class="safe-actions">
            <button type="button" class="btn btn-primary" id="printCase">${icon("download")}<span>Print or save as PDF</span></button>
            <button type="button" class="btn btn-secondary" id="copyCase">${icon("text")}<span>Copy summary</span></button>
          </div>
        </section>
        <section class="panel" aria-labelledby="evTitle">
          <div class="panel-head"><h2 id="evTitle">What you sent</h2><span class="small muted">${evidence.length} ${evidence.length === 1 ? "item" : "items"}</span></div>
          <ul class="evidence-lines">${evidence.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
        </section>
      </div>
      <aside class="stack">
        <section class="panel" aria-labelledby="tlTitle">
          <h2 id="tlTitle">What happened</h2>
          <ol class="timeline wide">${timeline.map((t) => `<li class="${t.tone || ""}"><time>${escapeHtml(when(t.at))}</time><span>${escapeHtml(t.text)}</span></li>`).join("")}</ol>
        </section>
        <div data-ollie>${justSent ? "Sent. You did the right thing. OCBC’s triage team will review it." : escapeHtml(c.statusText)}</div>
        <a class="btn btn-secondary" href="report.html">All your reports</a>
      </aside>
    </div>`;
  renderIcons(view);
  renderOllieTips();
  if (justSent) showToast(`Sent to OCBC as ${c.ref}. The triage team will review it.`);

  document.getElementById("printCase").addEventListener("click", () => window.print());
  document.getElementById("copyCase").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById("caseSummary").textContent);
      showToast("Summary copied");
    } catch (error) {
      showToast("Couldn’t copy. Select the summary and copy it yourself.", "error");
    }
  });
}

// ---------- Which view ----------
if (params.get("case")) showCase(params.get("case"));
else if (params.get("check")) showDraft(params.get("check"));
else showList();
