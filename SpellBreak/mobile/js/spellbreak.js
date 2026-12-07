// SpellBreak security layer for the banking app (SCRUM-48).
// One reusable module that any banking page loads; no browser extension needed:
//
//   <link rel="stylesheet" href="css/spellbreak.css" />
//   <script src="js/spellbreak.js"></script>
//   SpellBreak.init({ root: document.querySelector(".screen") });
//
// What it gives the page:
//   SpellBreak.api(path, options)        the SpellBreak API client (/api, with the login cookie)
//   SpellBreak.loadSettings()            the customer's settings, stored in MSSQL (GET /api/settings)
//   SpellBreak.saveSettings(changes)     PUT /api/settings
//   SpellBreak.isOn(feature)             only active when the customer switched SpellBreak (and that feature) on
//   SpellBreak.overlay({...})            a SpellBreak pop-up on top of any banking page
//   SpellBreak.guardTransfer(details)    the transfer hook: the payee and amount go to the risk check before
//                                        the money moves, and Smart Pause steps in when needed (SCRUM-19)
//   SpellBreak.decideTransfer(id, action, links)
//   SpellBreak.checkQr(payload) / SpellBreak.reviewQr(check) / SpellBreak.decideQr(id, action, amount)
//                                        the QR payment check (SCRUM-49)
// The server makes every decision; this module only shows it and records what the customer chose.

const SpellBreak = (() => {
  const FEATURES = ["pause", "spellbreak", "qr", "login", "statement"];
  let root = document.body;
  let mark = ""; // the page's own Ollie, if it has one
  let settings = null; // null until loaded (or when nobody is logged in)

  const escape = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (n) => `S$${Number(n).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  function init(options = {}) {
    root = options.root || document.body;
    mark = options.mark || "";
  }

  // ---------- API client ----------
  async function api(path, options = {}) {
    try {
      const response = await fetch(`/api${path}`, {
        credentials: "include",
        ...options,
        headers: options.body ? { "Content-Type": "application/json" } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, data };
    } catch (error) {
      return { ok: false, status: 0, data: { error: "Couldn’t reach SpellBreak. Check your connection and try again." } };
    }
  }

  // ---------- Settings (stored in MSSQL, per customer) ----------
  async function loadSettings() {
    const r = await api("/settings");
    settings = r.ok ? r.data : null;
    return settings;
  }

  async function saveSettings(changes) {
    const r = await api("/settings", { method: "PUT", body: changes });
    if (r.ok) settings = r.data;
    return r;
  }

  const isOn = (feature) => Boolean(settings && settings.extension_on && (!feature || (settings.features && settings.features[feature])));

  // ---------- Pop-up on any page ----------
  /**
   * @param o { tone: stop|pause|gentle|info, eyebrow, title, html, actions: [{ id, label, variant: primary|secondary|ghost }],
   *            dismissable: Esc and the backdrop close it (default false: a warning needs a choice) }
   * @returns Promise of the chosen action id (null if dismissed)
   */
  function overlay(o) {
    return new Promise((resolve) => {
      close(); // one at a time
      const back = document.createElement("div");
      back.className = "sb-backdrop";
      back.innerHTML = `
        <div class="sb-overlay sb-${escape(o.tone || "info")}" role="dialog" aria-modal="true" aria-labelledby="sbTitle">
          <div class="sb-head">${mark ? `<span class="sb-mark">${mark}</span>` : ""}<div>
            <div class="sb-eyebrow">SpellBreak${o.eyebrow ? `, ${escape(o.eyebrow)}` : ""}</div>
            <h2 id="sbTitle">${escape(o.title)}</h2></div></div>
          <div class="sb-body">${o.html || ""}</div>
          <div class="sb-actions">${(o.actions || [])
            .map((a) => `<button type="button" class="sb-btn sb-${escape(a.variant || "secondary")}" data-sb="${escape(a.id)}">${escape(a.label)}</button>`)
            .join("")}</div>
        </div>`;
      const finish = (value) => {
        document.removeEventListener("keydown", onKey);
        back.remove();
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === "Escape" && o.dismissable) finish(null);
      };
      back.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-sb]");
        if (btn) finish(btn.dataset.sb);
        else if (e.target === back && o.dismissable) finish(null);
      });
      document.addEventListener("keydown", onKey);
      root.appendChild(back);
      (back.querySelector(".sb-primary") || back.querySelector(".sb-btn"))?.focus();
      back._finish = finish;
    });
  }

  function close() {
    root.querySelectorAll(".sb-backdrop").forEach((b) => (b._finish ? b._finish(null) : b.remove()));
  }

  // The same choice the extra input asked for, e.g. picking what a QR is for
  function choose(o) {
    return overlay({
      ...o,
      html: `${o.html || ""}<div class="sb-options">${o.options
        .map((x) => `<button type="button" class="sb-option" data-sb="${escape(x.id)}"><strong>${escape(x.label)}</strong><span>${escape(x.hint || "")}</span></button>`)
        .join("")}</div>`,
    });
  }

  // ---------- Transfer hook (Smart Pause, SCRUM-19) ----------
  /**
   * Sends the payee and amount to the risk check (POST /api/transfers). The server pauses the transfer
   * when the warning signs stack up and the customer has Smart Pause on; then this shows why and asks.
   * @returns { ok, error, transfer, smartPause, balance, choice: verify|cancel|proceed (only when paused) }
   */
  async function guardTransfer(details) {
    const r = await api("/transfers", { method: "POST", body: details });
    if (!r.ok) return { ok: false, status: r.status, error: r.data.error || "Couldn’t make this transfer." };
    const result = { ok: true, transfer: r.data.transfer, smartPause: r.data.smart_pause, balance: r.data.balance };
    if (r.data.transfer.status !== "paused") return result;

    const reasons = r.data.smart_pause.reasons || [];
    const picked = await overlay({
      tone: "pause",
      eyebrow: "Smart Pause",
      title: "Let’s pause for a moment",
      html: `<p>This transfer of ${money(details.amount)} is different from your usual ones:</p>
        <ul class="sb-reasons">${reasons.map((x) => `<li>${escape(x)}</li>`).join("")}</ul>`,
      actions: [
        isOn("spellbreak") ? { id: "verify", label: "Verify first", variant: "primary" } : { id: "cancel", label: "Cancel transfer", variant: "primary" },
        ...(isOn("spellbreak") ? [{ id: "cancel", label: "Cancel transfer", variant: "secondary" }] : []),
        { id: "proceed", label: "I know what I’m doing", variant: "ghost" },
      ],
    });
    const choice = picked || "cancel"; // closed without a choice (e.g. the page changed): nothing is sent
    const action = { verify: "verified", cancel: "cancelled", proceed: "proceeded" }[choice];
    const saved = await decideTransfer(r.data.transfer.id, action);
    if (!saved.ok) return { ok: false, error: saved.data.error || "Couldn’t save your choice.", transfer: r.data.transfer };
    return { ...result, choice };
  }

  // What the customer did with a paused transfer: proceeded, cancelled, verified or reported
  const decideTransfer = (id, action, links = {}) => api(`/transfers/${id}/decision`, { method: "POST", body: { action, ...links } });

  // ---------- QR payment check (SCRUM-49) ----------
  const checkQr = (payload) => api("/qr/check", { method: "POST", body: { payload } });
  const decideQr = (id, action, amount) => api(`/qr/${id}/decision`, { method: "POST", body: amount ? { action, amount } : { action } });

  const PURPOSES = [
    { id: "gov", label: "Government fine", hint: "For example URA, LTA or HDB" },
    { id: "charity", label: "Charity", hint: "A donation" },
    { id: "shop", label: "Shop or merchant", hint: "Buying something" },
    { id: "person", label: "A person", hint: "Friend, family or seller" },
  ];
  const TONES = { stop: "stop", pause: "pause", gentle: "gentle" };
  const SAID = { gov: "Government fine", charity: "Charity", shop: "Shop or merchant", person: "A person" };

  /**
   * Runs the SpellBreak side of a scanned QR: asks what it's for when the server needs to know,
   * then shows any warning. Quiet when the customer has the QR check off.
   * @param check the POST /api/qr/check reply
   * @returns { verdict, choice: pay|cancel|report } (pay = go ahead, including "Pay anyway")
   */
  async function reviewQr(check) {
    let verdict = check.verdict;
    if (!check.protectionOn) return { verdict, choice: "pay" }; // QR check off: the bank page handles it alone
    let purpose = null;
    if (verdict.verdict === "ask") {
      purpose = await choose({ tone: "info", eyebrow: "QR check", title: "What are you paying for?", html: "<p>One tap, so I can check the QR matches.</p>", options: PURPOSES });
      if (!purpose) return { verdict, choice: "cancel" };
      const r = await api(`/qr/${check.id}/purpose`, { method: "PUT", body: { purpose } });
      if (!r.ok) return { verdict, choice: "cancel", error: r.data.error };
      verdict = r.data.verdict;
    }
    if (!TONES[verdict.verdict]) return { verdict, choice: "pay" };

    const payable = check.qr.kind === "paynow";
    const payee = check.qr.payee;
    const compare =
      purpose && payee && verdict.code.startsWith("personal_for_")
        ? `<div class="sb-compare"><div><span>You said</span><strong>${escape(SAID[purpose])}</strong></div><div><span>This QR pays</span><strong>${escape(payee.type)}</strong></div></div>`
        : "";
    const picked = await overlay({
      tone: TONES[verdict.verdict],
      eyebrow: "QR check",
      title: verdict.title,
      html: `<p>${escape(verdict.detail)}</p>${compare}`,
      actions: [
        { id: "cancel", label: verdict.verdict === "gentle" ? "Cancel" : "Cancel payment", variant: verdict.verdict === "gentle" ? "secondary" : "primary" },
        ...(verdict.verdict === "gentle" && payable ? [{ id: "pay", label: "It’s fine, continue", variant: "primary" }] : []),
        { id: "report", label: "Report this QR", variant: "secondary" },
        ...(verdict.verdict !== "gentle" && payable ? [{ id: "pay", label: "Pay anyway", variant: "ghost" }] : []),
      ],
    });
    return { verdict, choice: picked || "cancel" };
  }

  return {
    FEATURES,
    init,
    api,
    loadSettings,
    saveSettings,
    isOn,
    get settings() {
      return settings;
    },
    clearSettings() {
      settings = null;
    },
    overlay,
    close,
    guardTransfer,
    decideTransfer,
    checkQr,
    reviewQr,
    decideQr,
  };
})();
