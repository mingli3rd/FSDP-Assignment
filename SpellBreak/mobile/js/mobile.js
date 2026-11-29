// SpellBreak inside a mobile banking app (screens E1-E10).
// A tiny router swaps screens inside the phone. All people, accounts and money are synthetic.
//
// Flows:
//   Transfer:   transfer (E2) -> Smart Pause sheet (E3) -> verify (E4: check what they sent) -> result (E5)
//               Real: the account, the Smart Pause check (POST /api/transfers, SCRUM-19), the checks
//               (POST /api/checks and /api/checks/media) and the report (POST /api/cases).
//   QR payment: scan (E6) -> purpose sheet -> qr-mismatch (E7)          (prototype screens)
//   Login:      onetoken (E8)                                           (prototype screen)
//   Statements: statements (E9) -> purpose sheet -> statement-stop (E10) (prototype screens)
//   Setup:      security (E1), saved to the customer's account (GET/PUT /api/settings)

// ---------- Helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);

function escapeHtml(v) {
  return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-7v-3M17 21v-3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M14 9l2 2"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  alert: '<path d="M12 3 2 20h20Z"/><path d="M12 10v4M12 17.5v.01"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.01"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  report: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3Z"/>',
  play: '<path d="M8 5v14l11-7Z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  text: '<path d="M4 6h16M4 12h16M4 18h10"/>',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

// Same Ollie as the platform (port 3000)
function ollieSvg() {
  return `<svg viewBox="0 0 64 64" role="img" aria-label="Ollie">
  <path d="M13 21 L17 6 L27 15 Z" fill="#a00c17"/><path d="M51 21 L47 6 L37 15 Z" fill="#a00c17"/>
  <path d="M32 11 C48 11 56 23 56 37 C56 51 46 61 32 61 C18 61 8 51 8 37 C8 23 16 11 32 11 Z" fill="#d2101e"/>
  <path d="M22 50 Q32 57 42 50" stroke="#fff" stroke-opacity="0.35" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  <path d="M25 55 Q32 60 39 55" stroke="#fff" stroke-opacity="0.25" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  <circle cx="22.5" cy="31" r="10" fill="#fff"/><circle cx="41.5" cy="31" r="10" fill="#fff"/>
  <circle cx="23.5" cy="32" r="4.6" fill="#1e2533"/><circle cx="40.5" cy="32" r="4.6" fill="#1e2533"/>
  <circle cx="25" cy="30.4" r="1.5" fill="#fff"/><circle cx="42" cy="30.4" r="1.5" fill="#fff"/>
  <g class="lids" style="transform-box: fill-box; transform-origin: top"><rect x="12.5" y="21" width="20" height="20" rx="10" fill="#d2101e"/><rect x="31.5" y="21" width="20" height="20" rx="10" fill="#d2101e"/></g>
  <path d="M29 39 L35 39 L32 44 Z" fill="#f5a524"/></svg>`;
}
const ollie = () => `<span class="ollie">${ollieSvg()}</span>`;
const tip = (text, from) =>
  `<div class="ollie-tip">${ollie()}<div class="bubble">${from ? `<span class="from">${from}</span>` : ""}${text}</div></div>`;

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2600);
}

// ---------- Extension settings ----------
// Logged in: saved to the customer's account (GET/PUT /api/settings), so the Smart Pause check on the
// server and the platform's Extension page use the same settings. Logged out: kept in this browser.
const DEFAULT_STATE = {
  on: false,
  features: { pause: true, spellbreak: true, qr: true, login: true, statement: true },
};
let state = load();

function load() {
  try {
    return { ...DEFAULT_STATE, ...JSON.parse(localStorage.getItem("sb_mobile") || "{}") };
  } catch (e) {
    return structuredClone(DEFAULT_STATE);
  }
}
function save() {
  try { localStorage.setItem("sb_mobile", JSON.stringify(state)); } catch (e) { /* storage blocked */ }
  if (bank.user && bank.user.role === "customer") {
    api("/settings", { method: "PUT", body: { extension_on: state.on, features: state.features } }).then((r) => {
      if (!r.ok) toast(r.data.error || "Couldn’t save your settings.");
    });
  }
}
const active = (f) => state.on && state.features[f];

// ---------- Account (SCRUM-19): the logged-in customer's simulated bank account ----------
// /api requests go to the SpellBreak API through mobile-server.js, with the login cookie.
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
    return { ok: false, status: 0, data: { error: "Couldn’t reach SpellBreak. Is the server running (npm run dev)?" } };
  }
}

const bank = { user: null, account: null, error: "", loaded: false };
let pending = null;    // the transfer waiting on the Smart Pause sheet: { id, payee_name, payee_account, amount, isNew, reasons }
let lastSent = null;   // { payee_name, amount, paused } for the "Payment sent" screen
let lastCheck = null;  // the latest check from Verify first: { kind, data } (the API reply)
let lastReport = null; // { ref, transferCancelled } for the "Reported" screen

async function loadAccount() {
  const me = await api("/auth/me");
  bank.user = me.ok ? me.data : null;
  bank.account = null;
  bank.error = "";
  if (bank.user && bank.user.role === "customer") {
    const [acc, settings] = await Promise.all([api("/account"), api("/settings")]);
    if (acc.ok) bank.account = acc.data;
    else bank.error = acc.data.error || "Couldn’t load your account.";
    if (settings.ok) {
      state.on = settings.data.extension_on;
      Object.keys(state.features).forEach((k) => (state.features[k] = Boolean(settings.data.features[k])));
    }
  } else if (bank.user) {
    bank.error = "Staff accounts don’t have a bank account. Log in as a customer.";
  } else if (me.status === 0) {
    bank.error = me.data.error;
  }
  bank.loaded = true;
}

const firstName = () => (bank.user ? bank.user.name.split(" ")[0] : "");
const sgd = (n) => `S$${Number(n).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayLabel = (iso) => new Date(iso).toLocaleDateString("en-SG", { day: "numeric", month: "short" });

// Shown instead of account details when nobody is logged in
function loginPrompt(text) {
  return `<div class="card login-prompt">${ollie()}<div class="grow"><strong>Log in to your bank account</strong>
    <p>${escapeHtml(text || bank.error || "Log in to see your balance and make transfers.")}</p>
    <button type="button" class="btn btn-primary" data-go="login">Log in</button></div></div>`;
}

// ---------- Screens ----------
// Each screen: { title, back, tab, code (wireframe id), render() -> html, mount(view) }
const SCREENS = {
  home: {
    title: () => (bank.user ? `Good morning, ${firstName()}` : "Good morning"),
    tab: "home",
    render: () => `
      ${bank.account
        ? `<div class="account-card">
            <div class="label">${escapeHtml(bank.account.account_name)}</div>
            <div class="balance num">${sgd(bank.account.balance)}</div>
            <div class="acct">${escapeHtml(bank.user.name)}</div>
          </div>`
        : loginPrompt()}
      <div class="quick">
        <button type="button" data-go="transfer"><span class="q-icon">${icon("send")}</span>Transfer</button>
        <button type="button" data-go="scan"><span class="q-icon">${icon("qr")}</span>Scan & pay</button>
        <button type="button" data-go="onetoken"><span class="q-icon">${icon("key")}</span>OneToken</button>
        <button type="button" data-go="statements"><span class="q-icon">${icon("doc")}</span>Statements</button>
      </div>
      ${state.on
        ? `<button type="button" class="promo" data-go="security">${ollie()}<span><strong>Ollie is protecting you</strong><span>${Object.values(state.features).filter(Boolean).length} scam checks are on. Tap to change them.</span></span></button>`
        : `<button type="button" class="promo" data-go="security">${ollie()}<span><strong>Turn on scam protection</strong><span>Ollie pauses unusual payments so you can check first.</span></span></button>`}
      ${bank.account
        ? `<p class="section-title">Recent transfers</p>
           <div class="card">${bank.account.recent.length
             ? bank.account.recent.map((t) => `
               <div class="row"><div class="grow"><div class="title">${escapeHtml(t.payee_name)}</div><div class="meta">${dayLabel(t.created_at)}${t.status === "completed" ? "" : ` · ${t.status === "paused" ? "Paused by Smart Pause" : "Cancelled"}`}</div></div>
               <span class="num ${t.status === "completed" ? "" : "muted"}">${t.status === "cancelled" ? "" : "-"}${sgd(t.amount)}</span></div>`).join("")
             : `<p class="meta">No transfers yet.</p>`}</div>`
        : ""}`,
  },

  // Log in (the test accounts are synthetic people, see the README)
  login: {
    title: "Log in",
    back: "home",
    tab: "home",
    render: () => `
      ${tip("Log in to your account to see your balance and make transfers.")}
      <form class="card form" id="loginForm" style="margin-top:14px" novalidate>
        <p class="field-label" style="margin-top:0">Test accounts</p>
        <div class="chips" role="group" aria-label="Test accounts" style="margin-top:8px">
          <button type="button" class="chip" data-email="jason.tan@spellbreak.test">Jason Tan</button>
          <button type="button" class="chip" data-email="alex.lim@spellbreak.test">Alex Lim</button>
        </div>
        <label class="field-label" for="loginEmail">Email</label>
        <input class="m-input" id="loginEmail" type="email" autocomplete="username" required />
        <label class="field-label" for="loginPassword">Password</label>
        <input class="m-input" id="loginPassword" type="password" autocomplete="current-password" required />
        <p class="form-error" id="loginError" hidden></p>
        <button type="submit" class="btn btn-primary" style="margin-top:14px">Log in</button>
      </form>
      ${bank.user ? `<p class="meta" style="text-align:center;margin-top:12px">Logged in as ${escapeHtml(bank.user.name)}. <button type="button" class="text-btn" id="logout">Log out</button></p>` : ""}`,
    mount(view) {
      view.querySelectorAll("[data-email]").forEach((chip) =>
        chip.addEventListener("click", () => {
          $("#loginEmail", view).value = chip.dataset.email;
          view.querySelectorAll("[data-email]").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
          $("#loginPassword", view).focus();
        })
      );
      $("#loginForm", view).addEventListener("submit", async (e) => {
        e.preventDefault();
        const error = $("#loginError", view);
        const r = await api("/auth/login", { method: "POST", body: { email: $("#loginEmail", view).value.trim(), password: $("#loginPassword", view).value } });
        if (!r.ok) {
          error.textContent = r.data.error || "Couldn’t log in.";
          error.hidden = false;
          return;
        }
        await loadAccount();
        toast(`Logged in as ${bank.user.name}`);
        go(bank.account ? "transfer" : "home");
      });
      $("#logout", view)?.addEventListener("click", async () => {
        await api("/auth/logout", { method: "POST" });
        await loadAccount();
        toast("Logged out");
        go("home");
      });
    },
  },

  more: {
    title: "More",
    tab: "more",
    render: () => `
      <div class="card">
        <button type="button" class="row" style="width:100%;border-left:0;border-right:0;border-bottom:0;background:none;text-align:left" data-go="login"><span class="tile-icon">${icon("key")}</span><span class="grow"><span class="title">${bank.user ? escapeHtml(bank.user.name) : "Log in"}</span><br><span class="meta">${bank.user ? "Switch account or log out" : "See your balance and make transfers"}</span></span></button>
        <button type="button" class="row" style="width:100%;border-left:0;border-right:0;border-bottom:0;background:none;text-align:left" data-go="security"><span class="tile-icon">${icon("shield")}</span><span class="grow"><span class="title">Security</span><br><span class="meta">Scam protection extension</span></span><span class="badge ${state.on ? "clear" : "neutral"}">${state.on ? "On" : "Off"}</span></button>
        <button type="button" class="row" style="width:100%;border-left:0;border-right:0;border-bottom:0;background:none;text-align:left" data-go="statements"><span class="tile-icon">${icon("doc")}</span><span class="grow"><span class="title">e-Statements</span></span></button>
        <button type="button" class="row" style="width:100%;border-left:0;border-right:0;border-bottom:0;background:none;text-align:left" data-go="onetoken"><span class="tile-icon">${icon("key")}</span><span class="grow"><span class="title">OneToken</span></span></button>
      </div>`,
  },

  // E1
  security: {
    code: "E1",
    title: "Security extension",
    back: "more",
    tab: "more",
    render: () => `
      <div class="meet">${ollie()}<h2>Meet Ollie</h2><p>Extra scam protection inside the app. Turn it off anytime.</p></div>
      <div class="card" style="margin-top:16px">
        ${[
          ["pause", "Smart Pause", "Pauses unusual transfers"],
          ["spellbreak", "Spellbreak in payments", "Check a message before you pay"],
          ["qr", "QR payment check", "Checks who a QR really pays"],
          ["login", "Login Code Guard", "Hides codes until you confirm"],
          ["statement", "Statement Shield", "Asks who a statement is for"],
        ]
          .map(
            ([key, name, sub]) => `<label class="feature"><span class="grow"><strong>${name}</strong><span class="sub">${sub}</span></span>
            <span class="switch"><input type="checkbox" data-feature="${key}" ${state.features[key] ? "checked" : ""} aria-label="${name}" /><span class="track"></span></span></label>`
          )
          .join("")}
      </div>
      <div class="privacy">${icon("info")}<span>It only checks the action you are taking, using data the bank already has. It never reads your chats.</span></div>
      <div class="btn-stack">
        ${state.on
          ? `<button type="button" class="btn btn-secondary" id="turnOff">Turn off the extension</button>`
          : `<button type="button" class="btn btn-primary" id="turnOn">Turn on the extension</button>`}
      </div>`,
    mount(view) {
      view.querySelectorAll("[data-feature]").forEach((box) =>
        box.addEventListener("change", () => { state.features[box.dataset.feature] = box.checked; save(); })
      );
      $("#turnOn", view)?.addEventListener("click", () => { state.on = true; save(); toast("Ollie is on. Unusual transfers will be paused so you can check first."); go("home"); });
      $("#turnOff", view)?.addEventListener("click", () => { state.on = false; save(); toast("Extension turned off"); go("security"); });
    },
  },

  // E2  Transfer. Smart Pause runs on the server, using the customer's own history and settings (SCRUM-19).
  transfer: {
    code: "E2",
    title: "Transfer",
    back: "home",
    tab: "pay",
    render: () => {
      if (!bank.account) return loginPrompt("Log in to make a transfer. Smart Pause checks it against your own account history.");
      const saved = bank.account.payees;
      return `
      <form id="transferForm" novalidate>
        <div class="card">
          <label class="field-label" for="payeeSelect">To</label>
          <select class="m-input" id="payeeSelect">
            <option value="new">New payee</option>
            ${saved.map((p) => `<option value="${p.id}">${escapeHtml(p.payee_name)} (${escapeHtml(p.masked)})</option>`).join("")}
          </select>
          <div id="newPayee">
            <label class="field-label" for="payeeName">Payee name</label>
            <input class="m-input" id="payeeName" autocomplete="off" />
            <label class="field-label" for="payeeAccount">Account number</label>
            <input class="m-input num" id="payeeAccount" inputmode="numeric" placeholder="e.g. 451-302-2291" autocomplete="off" />
          </div>
        </div>
        <div class="card">
          <label class="field-label" for="amountInput">Amount (S$)</label>
          <input class="m-input amount num" id="amountInput" inputmode="decimal" placeholder="0.00" autocomplete="off" />
        </div>
        <div class="card">
          <div class="row"><div class="grow"><div class="field-label">From</div><div class="title">${escapeHtml(bank.account.account_name)}</div></div><div class="meta num" style="text-align:right">Available<br>${sgd(bank.account.balance)}</div></div>
          <div class="row"><div class="grow"><label class="field-label" for="reference">Reference</label><input class="m-input" id="reference" placeholder="Optional" autocomplete="off" /></div></div>
        </div>
        ${state.on ? `<div class="guard-note">${ollie()}<span>Ollie checks unusual transfers before they go.</span></div>` : ""}
        <p class="form-error" id="transferError" hidden></p>
        <div class="btn-stack"><button type="submit" class="btn btn-primary" id="transferNow">Transfer now</button></div>
      </form>`;
    },
    mount(view) {
      const form = $("#transferForm", view);
      if (!form) return;
      const select = $("#payeeSelect", view);
      select.addEventListener("change", () => ($("#newPayee", view).hidden = select.value !== "new"));

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const error = $("#transferError", view);
        const button = $("#transferNow", view);
        const savedPayee = bank.account.payees.find((p) => String(p.id) === select.value);
        const body = {
          payee_name: savedPayee ? savedPayee.payee_name : $("#payeeName", view).value.trim(),
          payee_account: savedPayee ? savedPayee.payee_account : $("#payeeAccount", view).value.trim(),
          amount: Number($("#amountInput", view).value.replace(/[^0-9.]/g, "")),
        };
        if (!body.payee_name || !body.payee_account) {
          error.textContent = "Choose a payee, or enter the new payee’s name and account number.";
          error.hidden = false;
          return;
        }
        if (!(body.amount > 0)) {
          error.textContent = "Enter the amount to send.";
          error.hidden = false;
          return;
        }
        error.hidden = true;
        button.disabled = true;
        button.textContent = active("pause") ? "Ollie is checking…" : "Sending…";
        const r = await api("/transfers", { method: "POST", body });
        button.disabled = false;
        button.textContent = "Transfer now";

        if (r.status === 401) return go("login");
        if (!r.ok) {
          error.textContent = r.data.error || "Couldn’t make this transfer.";
          error.hidden = false;
          return;
        }
        if (r.data.transfer.status === "paused") {
          pending = { id: r.data.transfer.id, payee_name: body.payee_name, payee_account: body.payee_account, amount: body.amount, isNew: !savedPayee, reasons: r.data.smart_pause.reasons };
          openSheet(smartPauseSheet(r.data.smart_pause));
        } else {
          lastSent = { payee_name: body.payee_name, amount: body.amount, paused: false };
          await loadAccount();
          go("sent");
        }
      });
    },
  },

  // E4  Verify first: check what they sent (a message, screenshot, voice note or video call).
  //     Runs the same live checks as Quick Scam Check, together with the paused payment.
  verify: {
    code: "E4",
    title: "Verify first",
    back: "home",
    tab: "pay",
    render: () => {
      if (!bank.user || bank.user.role !== "customer") return loginPrompt("Log in to check a message, screenshot, voice note or video call.");
      const k = VERIFY_KINDS[verifyKind];
      return `
      ${tip(pending
        ? `Before you send ${sgd(pending.amount)} to ${pending.payee_name}, check what they sent you. I’ll check it together with this payment.`
        : "Got a request for money? Check the message, screenshot, voice note or video call first.")}
      <div class="chips" role="group" aria-label="What are you checking?" style="margin-top:16px" id="kinds">
        ${Object.entries(VERIFY_KINDS).map(([key, v]) => `<button type="button" class="chip" aria-pressed="${key === verifyKind}" data-kind="${key}">${v.label}</button>`).join("")}
      </div>
      <form class="card form" id="verifyForm" style="margin-top:14px" novalidate>
        ${verifyKind === "text"
          ? `<label class="field-label" for="vText" style="margin-top:0">Message or link</label>
             <textarea class="m-input" id="vText" rows="5" placeholder="Paste what they sent you"></textarea>`
          : `<label class="file-pick" for="vFile">${icon(k.icon)}<span class="grow"><strong id="vFileName">${k.pick}</strong><span class="meta">${k.hint}</span></span></label>
             <input type="file" id="vFile" accept="${k.accept}" hidden />
             <label class="field-label" for="vNote">What happened <span class="muted">(optional)</span></label>
             <textarea class="m-input" id="vNote" rows="3" placeholder="Who contacted you and what did they ask for?"></textarea>`}
        <label class="field-label" for="vSource">Where did you get it?</label>
        <select class="m-input" id="vSource">${SOURCES.map((x) => `<option ${x === k.source ? "selected" : ""}>${x}</option>`).join("")}</select>
        <p class="form-error" id="verifyError" hidden></p>
      </form>
      <div id="checkArea"><div class="btn-stack"><button type="button" class="btn btn-primary" id="checkIt">Check with SpellBreak</button></div></div>
      <p class="small muted" style="text-align:center;margin-top:10px">Card numbers, NRICs and codes are hidden before anything is checked. Recordings are deleted after the check.</p>`;
    },
    mount(view) {
      view.querySelectorAll("#kinds .chip").forEach((chip) =>
        chip.addEventListener("click", () => {
          verifyKind = chip.dataset.kind;
          go("verify");
        })
      );
      const file = $("#vFile", view);
      file?.addEventListener("change", () => {
        if (file.files[0]) $("#vFileName", view).textContent = file.files[0].name;
      });
      $("#checkIt", view)?.addEventListener("click", () => runCheck(view));
    },
  },

  // E5  The check's result, with what to do about the paused payment
  result: {
    code: "E5",
    title: "Check result",
    back: "verify",
    tab: "pay",
    render: () =>
      lastCheck
        ? resultHtml(lastCheck)
        : `${tip("Check a message or recording first.")}<div class="btn-stack"><button type="button" class="btn btn-primary" data-go="verify">Verify first</button></div>`,
    mount(view) {
      $("#reportIt", view)?.addEventListener("click", () => reportCase($("#reportIt", view)));
      $("#cancelIt", view)?.addEventListener("click", async () => {
        if (await decide("cancelled")) {
          toast("Transfer cancelled. Your money stayed in your account.");
          go("home");
        }
      });
      $("#goAhead", view)?.addEventListener("click", async () => {
        if (await decide("proceeded")) go("sent");
      });
    },
  },

  // E6
  scan: {
    code: "E6",
    title: "Scan and pay",
    back: "home",
    tab: "pay",
    render: () => `
      <div class="card qr-scanned"><span class="qr-art" aria-hidden="true"></span><div><div class="title" style="font-weight:700">QR scanned</div><div class="meta">PayNow QR, S$180.00</div>
      ${active("qr") ? `<span class="badge signs" style="margin-top:6px">You haven’t paid this payee before</span>` : ""}</div></div>
      ${active("qr")
        ? `<div class="btn-stack"><button type="button" class="btn btn-primary" id="qrNext">Continue</button></div>`
        : `<div class="card"><div class="row"><div class="grow"><div class="field-label">Pay to</div><div class="title">TAN AH KOW</div></div><span class="num title">S$180.00</span></div></div>
           <div class="btn-stack"><button type="button" class="btn btn-primary" data-go="sent">Pay S$180.00</button></div>`}`,
    mount(view) {
      $("#qrNext", view)?.addEventListener("click", () => openSheet(qrPurposeSheet()));
      if (active("qr")) openSheet(qrPurposeSheet());
    },
  },

  // E7
  "qr-mismatch": {
    code: "E7",
    title: "Scan and pay",
    back: "scan",
    tab: "pay",
    render: () => `
      <div class="card">
        <div class="row"><div class="grow"><div class="field-label">Pay to</div><div class="title">TAN AH KOW</div><div class="meta">Personal account, PayNow</div></div><span class="num title">S$180.00</span></div>
      </div>
      <div class="card" style="border-color:#f3c3c7">
        <div class="pause-head">${ollie()}<div><div class="eyebrow">Smart Pause, QR check</div><h2 style="font-size:1.15rem">This QR pays a person, not a government agency</h2></div></div>
        <p style="margin-top:10px;color:var(--ink-2)">You said this is a ${escapeHtml(session.qrPurpose || "government fine")}, but this QR pays a personal account. Government fines are never paid to individuals.</p>
        <div class="compare"><div><span>You said</span><strong>${escapeHtml(session.qrPurposeShort || "Government fine")}</strong></div><div><span>This QR pays</span><strong>Personal account</strong></div></div>
      </div>
      <div class="btn-stack">
        <button type="button" class="btn btn-primary" data-go="home" data-toast="Payment cancelled. Nothing was sent.">Cancel payment</button>
        <button type="button" class="btn btn-secondary" data-go="reported-qr">${icon("report")}Report this QR</button>
      </div>
      <button type="button" class="text-btn" data-go="sent">Pay anyway</button>`,
  },

  // E8
  onetoken: {
    code: "E8",
    title: "OneToken",
    back: "home",
    tab: "home",
    render: () => active("login")
      ? `
      <div class="card">
        <div class="pause-head">${ollie()}<div><div class="eyebrow">Login Code Guard</div><h2 style="font-size:1.15rem">A device is trying to log in to your account</h2></div></div>
        <dl class="facts" style="margin-top:14px">
          <div><dt>Location</dt><dd class="alert">Phnom Penh, Cambodia</dd></div>
          <div><dt>Device</dt><dd>Android, Chrome</dd></div>
          <div><dt>Time</dt><dd>Today, 9:41 pm</dd></div>
        </dl>
        <div class="hidden-code" id="codeBox"><div class="dots">••••••</div><span>Code hidden until you confirm</span></div>
        <ul class="warn-list">
          <li>${icon("alert")}No friend or family member ever needs your bank code.</li>
          <li>${icon("alert")}If someone told you to ignore this screen, that’s part of the scam.</li>
        </ul>
      </div>
      <p class="section-title" style="text-align:center">Is this you?</p>
      <div class="btn-stack" style="margin-top:0" id="codeActions">
        <button type="button" class="btn btn-secondary" id="itsMe">Yes, this is me</button>
        <button type="button" class="btn btn-primary" id="notMe">No, someone asked me for it</button>
      </div>`
      : `<div class="card" style="text-align:center"><p class="field-label">Your OneToken code</p><div class="amount num" style="letter-spacing:0.12em">${code()}</div><p class="meta">Expires in 30 seconds</p></div>
         <p class="small muted" style="margin-top:12px;text-align:center">Turn on Login Code Guard in Security to see where a login comes from before the code shows.</p>`,
    mount(view) {
      $("#itsMe", view)?.addEventListener("click", () => {
        $("#codeBox", view).innerHTML = `<div class="code num">${code()}</div><span>Only enter this on a login you started yourself</span>`;
        $("#codeActions", view).innerHTML = `<button type="button" class="btn btn-secondary" data-go="home">Done</button>`;
      });
      $("#notMe", view)?.addEventListener("click", () => go("login-blocked"));
    },
  },

  // E9
  statements: {
    code: "E9",
    title: "e-Statements",
    back: "home",
    tab: "more",
    render: () => `
      <div class="card">
        ${["October 2026", "September 2026", "August 2026"]
          .map((m) => `<div class="row"><span class="tile-icon">${icon("doc")}</span><div class="grow"><div class="title">${m}</div><div class="meta">360 Account</div></div><button type="button" class="btn btn-secondary" style="width:auto;min-height:38px;padding:6px 14px" data-month="${m}">${icon("download")}Download</button></div>`)
          .join("")}
      </div>`,
    mount(view) {
      view.querySelectorAll("[data-month]").forEach((btn) =>
        btn.addEventListener("click", () => {
          session.month = btn.dataset.month;
          if (active("statement")) openSheet(statementSheet());
          else toast(`${session.month} statement downloaded`);
        })
      );
    },
  },

  // E10
  "statement-stop": {
    code: "E10",
    title: "e-Statements",
    back: "statements",
    tab: "more",
    render: () => `
      <div class="card" style="border-color:#f3c3c7">
        <div class="eyebrow">Statement Shield</div>
        <h2 style="font-size:1.25rem;margin-top:4px">Recruiters don’t need your bank statements to hire you</h2>
        <p style="margin-top:8px;color:var(--ink-2)">Fake recruiters use real statements to make fake identities look real, and to open accounts or loans in your name.</p>
      </div>
      <div style="margin-top:14px">${tip("A real employer won’t ask for statements over WhatsApp or Telegram.")}</div>
      <div class="btn-stack">
        <button type="button" class="btn btn-primary" data-go="statements" data-toast="Download cancelled">Cancel download</button>
        <button type="button" class="btn btn-secondary" data-go="reported-request">${icon("report")}Report this request</button>
      </div>
      <div class="card" style="margin-top:18px">
        <div class="title" style="font-weight:700">Need to share it for a real reason?</div>
        <p class="meta" style="margin-top:4px">Get a safer copy: watermarked for one company, account number masked, balance summary only.</p>
        <button type="button" class="btn btn-dark" style="margin-top:12px" data-toast="Safer copy downloaded (watermarked, masked)">${icon("download")}Download safer copy</button>
      </div>`,
  },

  // ---- Outcome screens ----
  sent: {
    title: "Transfer",
    back: "home",
    tab: "pay",
    render: () => `
      <div class="done bad"><span class="big-icon">${icon("send")}</span><h2>Payment sent</h2>
      ${lastSent ? `<p class="num"><strong>${sgd(lastSent.amount)}</strong> to ${escapeHtml(lastSent.payee_name)}${bank.account ? `. Balance now ${sgd(bank.account.balance)}` : ""}.</p>` : ""}
      <p>${!state.on ? "Tip: turn on the scam protection extension so Ollie can pause unusual payments." : lastSent && lastSent.paused ? "Smart Pause saved why it paused this transfer, in case you need to report it later." : ""}</p></div>
      <div class="btn-stack"><button type="button" class="btn btn-secondary" data-go="home">Back to home</button>${state.on ? "" : `<button type="button" class="btn btn-primary" data-go="security">Turn on scam protection</button>`}</div>`,
    mount() {
      lastSent = null; // shown once, so a later "sent" screen (like a QR payment) doesn't repeat it
    },
  },
  reported: {
    title: "Reported",
    back: "home",
    tab: "pay",
    render: () => `
      ${lastReport && lastReport.transferCancelled
        ? `<div class="done good"><span class="big-icon">${icon("check")}</span><h2>Your money is safe</h2>
           <p>The transfer was cancelled and your report was sent to the OCBC triage team with what SpellBreak found.</p>`
        : `<div class="done good"><span class="big-icon">${icon("check")}</span><h2>Report sent</h2>
           <p>Your report was sent to the OCBC triage team with what SpellBreak found.</p>`}
      ${lastReport ? `<span class="case-ref num">Case ${escapeHtml(lastReport.ref)}</span>` : ""}</div>
      <div style="margin-top:18px">${tip(lastReport && lastReport.transferCancelled ? "You did the right thing. Your money did not leave your account." : "Thank you. Reports help OCBC warn other customers about this scam.")}</div>
      <div class="btn-stack"><button type="button" class="btn btn-secondary" data-go="home">Back to home</button></div>`,
  },
  "reported-qr": {
    title: "QR reported",
    back: "home",
    tab: "pay",
    render: () => `
      <div class="done good"><span class="big-icon">${icon("check")}</span><h2>QR reported, payment cancelled</h2>
      <p>Thanks. Other customers will be warned before paying this QR.</p><span class="case-ref num">Case RC-2042</span></div>
      <div class="btn-stack"><button type="button" class="btn btn-secondary" data-go="home">Back to home</button></div>`,
  },
  "reported-request": {
    title: "Request reported",
    back: "statements",
    tab: "more",
    render: () => `
      <div class="done good"><span class="big-icon">${icon("check")}</span><h2>Request reported</h2>
      <p>Your statement was not downloaded. If you already sent one, call the bank so they can watch your account.</p><span class="case-ref num">Case RC-2043</span></div>
      <div class="btn-stack"><button type="button" class="btn btn-secondary" data-go="home">Back to home</button></div>`,
  },
  "login-blocked": {
    title: "Login blocked",
    back: "home",
    tab: "home",
    render: () => `
      <div class="done good"><span class="big-icon">${icon("lock")}</span><h2>We blocked that login</h2>
      <p>The code was never shown. Hang up on anyone asking for it, and don’t share any codes that arrive next.</p><span class="case-ref num">Case RC-2044</span></div>
      <div class="btn-stack"><button type="button" class="btn btn-primary" data-toast="Calling the bank's official hotline">${icon("phone")}Call the bank</button><button type="button" class="btn btn-secondary" data-go="home">Back to home</button></div>`,
  },
};

// ---------- Bottom sheets ----------

// What the customer chose on the Smart Pause sheet, saved on the server (SCRUM-19)
async function decide(action, links = {}) {
  if (!pending) return true;
  const r = await api(`/transfers/${pending.id}/decision`, { method: "POST", body: { action, ...links } });
  if (!r.ok) {
    toast(r.data.error || "Couldn’t save your choice.");
    return false;
  }
  if (action === "proceeded") lastSent = { payee_name: pending.payee_name, amount: pending.amount, paused: true };
  if (action !== "verified") pending = null; // still waiting while they verify
  await loadAccount();
  return true;
}

// E3 Smart Pause: the reasons come from the server's check of this transfer
function smartPauseSheet(result) {
  return {
    code: "E3",
    html: `
      <div class="pause-head">${ollie()}<div><div class="eyebrow">Smart Pause</div><h2 id="sheetTitle">Let’s pause for a moment</h2></div></div>
      <p style="margin-top:12px;color:var(--ink-2)">This transfer is different from your usual ones:</p>
      <ul class="reasons">
        ${result.reasons.map((r) => `<li>${icon("alert")}${escapeHtml(r)}</li>`).join("")}
      </ul>
      <div class="btn-stack">
        ${active("spellbreak")
          ? `<button type="button" class="btn btn-primary" id="pauseVerify">Verify first</button>`
          : `<button type="button" class="btn btn-primary" id="pauseCancel">Cancel transfer</button>`}
        <button type="button" class="btn btn-ghost" id="pauseProceed">I know what I’m doing</button>
      </div>`,
    mount(el) {
      $("#pauseVerify", el)?.addEventListener("click", async () => {
        if (await decide("verified")) go("verify");
      });
      $("#pauseCancel", el)?.addEventListener("click", async () => {
        if (await decide("cancelled")) {
          toast("Transfer cancelled");
          go("home");
        }
      });
      $("#pauseProceed", el).addEventListener("click", async () => {
        if (await decide("proceeded")) go("sent");
      });
    },
  };
}

// E6 purpose question
function qrPurposeSheet() {
  const opts = [
    ["gov", "Government fine", "For example URA, LTA or HDB"],
    ["charity", "Charity", "A donation"],
    ["shop", "Shop or merchant", "Buying something"],
    ["person", "A person", "Friend, family or seller"],
  ];
  return {
    code: "E6",
    html: `
      <h2 id="sheetTitle" style="font-size:1.25rem">What are you paying for?</h2>
      <p class="muted small" style="margin:4px 0 14px">One tap, so we can check the QR matches.</p>
      <div class="options" role="radiogroup" aria-labelledby="sheetTitle" id="qrOptions">
        ${opts.map(([v, t, s]) => `<button type="button" class="option" role="radio" aria-checked="false" data-v="${v}" data-label="${t}"><span class="radio"></span><span class="grow"><strong>${t}</strong><span class="sub">${s}</span></span></button>`).join("")}
      </div>
      <div class="btn-stack"><button type="button" class="btn btn-primary" id="qrContinue" disabled>Continue</button></div>`,
    mount(sheet) {
      let picked = null;
      sheet.querySelectorAll(".option").forEach((o) =>
        o.addEventListener("click", () => {
          picked = o;
          sheet.querySelectorAll(".option").forEach((x) => x.setAttribute("aria-checked", String(x === o)));
          $("#qrContinue", sheet).disabled = false;
        })
      );
      $("#qrContinue", sheet).addEventListener("click", () => {
        session.qrPurposeShort = picked.dataset.label;
        session.qrPurpose = picked.dataset.v === "gov" ? "URA fine" : picked.dataset.label.toLowerCase();
        // The QR pays a personal account: only a mismatch for government, charity or shop payments
        if (picked.dataset.v === "person") { closeSheet(); go("sent"); }
        else go("qr-mismatch");
      });
    },
  };
}

// E9 who is the statement for?
function statementSheet() {
  const who = ["Myself", "Government agency", "Bank or licensed lender", "Landlord or property agent", "Employer or recruiter", "Someone I met online"];
  return {
    code: "E9",
    html: `
      <h2 id="sheetTitle" style="font-size:1.25rem">Who is this document for?</h2>
      <p class="muted small" style="margin:4px 0 12px">${escapeHtml(session.month || "")} statement</p>
      <div class="options" role="radiogroup" aria-labelledby="sheetTitle" id="whoOptions">
        ${who.map((w) => `<button type="button" class="option" role="radio" aria-checked="false" data-who="${w}"><span class="radio"></span><span class="grow"><strong>${w}</strong></span></button>`).join("")}
      </div>
      <p class="section-title" id="howLabel">How did they ask for it?</p>
      <div class="options" role="radiogroup" aria-labelledby="howLabel" id="howOptions">
        <button type="button" class="option" role="radio" aria-checked="false" data-how="official"><span class="radio"></span><span class="grow"><strong>Email, in person or website</strong></span></button>
        <button type="button" class="option" role="radio" aria-checked="false" data-how="chat"><span class="radio"></span><span class="grow"><strong>WhatsApp, Telegram or chat</strong></span></button>
      </div>
      <div class="btn-stack"><button type="button" class="btn btn-primary" id="stmtContinue" disabled>Continue</button></div>`,
    mount(sheet) {
      let whoPick = null;
      let howPick = null;
      const update = () => ($("#stmtContinue", sheet).disabled = !(whoPick && (whoPick === "Myself" || howPick)));
      sheet.querySelectorAll("#whoOptions .option").forEach((o) =>
        o.addEventListener("click", () => {
          whoPick = o.dataset.who;
          sheet.querySelectorAll("#whoOptions .option").forEach((x) => x.setAttribute("aria-checked", String(x === o)));
          update();
        })
      );
      sheet.querySelectorAll("#howOptions .option").forEach((o) =>
        o.addEventListener("click", () => {
          howPick = o.dataset.how;
          sheet.querySelectorAll("#howOptions .option").forEach((x) => x.setAttribute("aria-checked", String(x === o)));
          update();
        })
      );
      $("#stmtContinue", sheet).addEventListener("click", () => {
        const risky = ["Employer or recruiter", "Someone I met online"].includes(whoPick) || (howPick === "chat" && whoPick !== "Myself");
        if (risky) go("statement-stop");
        else { closeSheet(); toast(`${session.month} statement downloaded`); }
      });
    },
  };
}

// QR and statement screens remember the customer's answers here
const session = {};

// ---------- Verify first: the real checks ----------
const VERIFY_KINDS = {
  text: { label: "Message or link", source: "WhatsApp" },
  image: { label: "Screenshot", icon: "doc", pick: "Choose a screenshot", hint: "PNG or JPG, up to 5 MB", accept: "image/png,image/jpeg,image/webp", source: "WhatsApp" },
  voice: { label: "Voice note", icon: "mic", pick: "Choose a voice note", hint: "MP3, M4A or WAV, up to 2 minutes", accept: "audio/*", source: "WhatsApp" },
  video: { label: "Video call", icon: "video", pick: "Choose the call recording", hint: "MP4 or MOV, up to 2 minutes", accept: "video/*", source: "Video call" },
};
const SOURCES = ["WhatsApp", "SMS", "Telegram", "Phone call", "Video call", "Email", "Other"];
let verifyKind = "video";

const CHECK_STEPS = {
  text: ["Hiding card numbers, NRICs and codes", "Text agent: reading the message", "Explainer: combining the findings"],
  image: ["Hiding card numbers, NRICs and codes", "Image agent: reading the screenshot", "Explainer: combining the findings"],
  voice: ["Reading the voice note", "Voice agent: writing down what was said", "Text agent: reading what was said", "Explainer: combining the findings"],
  video: ["Taking key frames and the sound from the video", "Face check: looking for face swaps and AI-made pictures", "Voice agent: writing down what was said", "Text agent: reading what was said", "Explainer: combining the findings"],
};

// Steps tick by while the server works, then wait on the last one until the answer arrives
function showProgress(area, kind) {
  const steps = CHECK_STEPS[kind];
  area.innerHTML = `<div class="card scan-progress" aria-live="polite"><ul>${steps.map((x) => `<li><span class="dot"></span>${x}</li>`).join("")}</ul></div>`;
  area.scrollIntoView({ behavior: "smooth", block: "end" });
  const items = area.querySelectorAll("li");
  let i = 0;
  items[0].className = "active";
  const timer = setInterval(() => {
    if (i >= items.length - 1) return;
    items[i].className = "done";
    i += 1;
    items[i].className = "active";
  }, 2200);
  return () => clearInterval(timer);
}

async function runCheck(view) {
  const error = $("#verifyError", view);
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };
  error.hidden = true;
  const kind = verifyKind;
  const form = new FormData();
  form.append("source", $("#vSource", view).value);
  if (pending) {
    // The paused payment goes with the check (payee match and the payment's own risk)
    form.append("payee_name", pending.payee_name);
    form.append("payee_account", pending.payee_account);
    form.append("amount", String(pending.amount));
  }
  let path = "/checks";
  if (kind === "text") {
    const text = $("#vText", view).value.trim();
    if (text.length < 3) return fail("Paste the message or link to check.");
    form.append("mode", "text");
    form.append("text", text);
  } else {
    const file = $("#vFile", view).files[0];
    if (!file) return fail(`${VERIFY_KINDS[kind].pick}.`);
    const note = $("#vNote", view).value.trim();
    if (kind === "image") {
      form.append("mode", "image");
      form.append("text", note);
    } else {
      path = "/checks/media";
      form.append("note", note);
    }
    form.append("file", file);
  }

  const stop = showProgress($("#checkArea", view), kind);
  let response = null;
  let data = {};
  try {
    response = await fetch(`/api${path}`, { method: "POST", credentials: "include", body: form });
    data = await response.json().catch(() => ({}));
  } catch (e) {
    response = null;
  }
  stop();
  if (!response || !response.ok) {
    $("#checkArea", view).innerHTML = `<div class="btn-stack"><button type="button" class="btn btn-primary" id="checkIt">Try again</button></div>`;
    $("#checkIt", view).addEventListener("click", () => runCheck(view));
    if (response && response.status === 401) return go("login");
    return fail(!response ? "Couldn’t reach SpellBreak. Check your connection and try again." : data.error || "Couldn’t check this. Please try again.");
  }
  lastCheck = { kind, data };
  go("result");
}

const LEVEL_VIEW = {
  likely_scam: { cls: "scam", title: "Likely scam", icon: "x", n: 2 },
  some_signs: { cls: "signs", title: "Some scam signs", icon: "alert", n: 1 },
  no_common_signs: { cls: "clear", title: "No common scam signs", icon: "check", n: 0 },
};
const SCAN_WORDS = {
  high: ["scam", "Strong AI signs"],
  medium: ["signs", "Some AI signs"],
  low: ["clear", "No strong AI signs"],
  couldnt_check: ["neutral", "Couldn’t check"],
};

// Ollie's one-line advice for the result
function adviceFor(final) {
  const rules = (final.risk && final.risk.rules) || [];
  if (final.level === "no_common_signs") {
    return pending
      ? "I didn’t find common scam signs. If you know this payee, you can go ahead. If anything feels off, call them on a number you already have."
      : "I didn’t find common scam signs. If they later ask for money, codes or your details, check again.";
  }
  if (rules.includes("payee_match")) return "Stop. What they sent names the account you’re about to pay. Don’t send the money until you’ve checked with them on a number you already have.";
  if (rules.includes("known_person")) return "Hang up and call them back on the number saved in your phone before you pay anything.";
  if (final.safe_actions && final.safe_actions[0]) return final.safe_actions[0];
  return "Don’t send money or share codes until you’ve checked with them another way.";
}

const clockTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

function resultHtml({ data }) {
  const final = data.final;
  const lv = LEVEL_VIEW[final.level] || LEVEL_VIEW.some_signs;
  const scan = data.deepfake || null;
  const match = final.match;
  const reasons = (final.risk && final.risk.reasons) || [];
  const tricks = final.tricks || [];
  const isScam = final.level !== "no_common_signs";

  const scanRows = scan
    ? [
        scan.frames && scan.frames.length ? ["Face and picture", "video", scan.videoLevel, scan.videoScore, ""] : null,
        ["Voice", "mic", scan.voiceLevel, scan.voiceScore, scan.voiceLevel === "couldnt_check" ? "Voice clone check coming soon" : ""],
      ]
        .filter(Boolean)
        .map(([name, ic, level, score, label]) => {
          const [cls, word] = SCAN_WORDS[level] || SCAN_WORDS.couldnt_check;
          const width = typeof score === "number" ? Math.max(4, Math.round(score * 100)) : 0;
          return `<div class="scan-row"><div class="scan-top"><span class="scan-name">${icon(ic)}${name}</span><span class="badge ${cls}">${label || word}</span></div>
            <div class="scan-bar"><i class="${cls}" style="width:${width}%"></i></div></div>`;
        })
        .join("")
    : "";
  const frames =
    scan && scan.frames
      ? scan.frames
          .map((f) => {
            const [cls, word] = SCAN_WORDS[f.level] || SCAN_WORDS.couldnt_check;
            return `<figure class="frame ${f.level === "high" ? "flagged" : ""}"><div class="frame-img"><img src="${f.image}" alt="Frame at ${clockTime(f.position)}" /><span class="stamp num">${clockTime(f.position)}</span></div>
              <figcaption><span class="badge ${cls}">${word}</span></figcaption></figure>`;
          })
          .join("")
      : "";

  const actions = pending
    ? isScam
      ? `<button type="button" class="btn btn-primary" id="reportIt">${icon("report")}Cancel and report</button>
         <button type="button" class="btn btn-secondary" id="cancelIt">Cancel the transfer</button>
         <button type="button" class="btn btn-ghost" id="goAhead">Send ${sgd(pending.amount)} anyway</button>`
      : `<button type="button" class="btn btn-primary" id="goAhead">Send ${sgd(pending.amount)} to ${escapeHtml(pending.payee_name)}</button>
         <button type="button" class="btn btn-secondary" id="cancelIt">Cancel the transfer</button>`
    : isScam
      ? `<button type="button" class="btn btn-primary" id="reportIt">${icon("report")}Report to OCBC</button>
         <button type="button" class="btn btn-secondary" data-go="home">Done</button>`
      : `<button type="button" class="btn btn-secondary" data-go="home">Done</button>`;

  return `
    <div class="verdict ${lv.cls}"><span class="v-icon">${icon(lv.icon)}</span><div><div class="v-title">${lv.title}</div>
      <div class="v-sub">${escapeHtml(match ? match.name : isScam ? "Possible scam" : "Nothing common found")}</div></div></div>
    <div class="meter">${["No common signs", "Some signs", "Likely scam"].map((l, i) => `<span class="on ${i === lv.n ? "active" : ""}">${l}</span>`).join("")}</div>
    <div style="margin-top:16px">${tip(adviceFor(final))}</div>

    ${match ? `<div class="card match-card" style="margin-top:14px">
      <div class="meta">${match.strength === "close" ? "Looks like a known scam" : "Might be a known scam"}</div>
      <div class="title">${escapeHtml(match.name)}</div>
      <p class="small" style="margin:6px 0 0;color:var(--ink-2)">${escapeHtml(match.explanation)}</p>
      <div class="chips" style="margin-top:10px">${match.usual_tricks.map((t) => `<span class="chip ${t.found ? "found" : ""}">${t.found ? icon("check") : ""}${escapeHtml(t.name)}</span>`).join("")}</div>
    </div>` : ""}

    ${reasons.length ? `<p class="section-title">${isScam ? "Why SpellBreak flagged this" : "What SpellBreak checked"}</p>
      <ul class="reasons ${isScam ? "" : "calm"}">${reasons.map((r) => `<li>${icon(isScam ? "alert" : "check")}${escapeHtml(r)}</li>`).join("")}</ul>` : ""}

    ${scanRows ? `<p class="section-title">What the deepfake scan found</p><div class="card scan-rows">${scanRows}</div>` : ""}
    ${frames ? `<p class="section-title">Frames checked</p><div class="frames">${frames}</div>` : ""}

    ${data.transcript || tricks.length ? `<p class="section-title">${data.transcript ? "What was said" : "Scam tricks found"}</p><div class="card">
      ${data.transcript ? `<blockquote class="said">${escapeHtml(data.transcript)}</blockquote>` : ""}
      ${tricks.length ? `<ol class="tricks" style="margin-top:${data.transcript ? 12 : 0}px">${tricks.map((t) => `<li><span><strong>${escapeHtml(t.name)}</strong>${t.quote ? `<br>“${escapeHtml(t.quote)}”` : ""}</span></li>`).join("")}</ol>` : ""}
    </div>` : ""}

    ${final.safe_actions && final.safe_actions.length ? `<p class="section-title">What to do</p><div class="card"><ul class="safe-list">${final.safe_actions.map((a) => `<li>${icon("check")}${escapeHtml(a)}</li>`).join("")}</ul></div>` : ""}

    <div class="btn-stack">${actions}</div>
    ${data.saved ? `<p class="small muted" style="text-align:center;margin-top:8px">Saved to your check history. Recordings are never kept.</p>` : ""}`;
}

// ---------- Report to OCBC (a real case for the triage team) ----------
// The scam type staff see on the triage dashboard and Analytics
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

async function reportCase(button) {
  const { data } = lastCheck;
  const final = data.final;
  const tricks = final.tricks || [];
  const reasons = (final.risk && final.risk.reasons) || [];
  // Only what SpellBreak found (already masked), never the customer's original message or file
  const evidence = [
    ...(pending ? pending.reasons.map((r) => `Smart Pause: ${r}`) : []),
    ...reasons,
    ...tricks.map((t) => `${t.name}${t.quote ? `: “${t.quote}”` : ""}`),
    data.transcript ? `What was said: “${data.transcript}”` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);
  const body = {
    scam_type: CASE_TYPES[final.scam_type] || "Other",
    looks_like: (final.match ? final.match.name : "Possible scam").slice(0, 150),
    risk_score: final.risk ? final.risk.score : final.level === "likely_scam" ? 80 : 55,
    amount: pending ? pending.amount : null,
    amount_note: pending ? `${sgd(pending.amount)} to ${pending.isNew ? "new payee" : pending.payee_name}`.slice(0, 150) : "",
    source: pending ? "Mobile app, Smart Pause" : "Mobile app, Verify first",
    evidence: evidence || "Reported from a SpellBreak check.",
    signals: [...new Set([...(pending && pending.isNew ? ["New payee"] : []), ...tricks.map((t) => t.name)])].slice(0, 10).map((x) => x.slice(0, 60)),
    summary: [final.claimed_identity && `Claimed to be: ${final.claimed_identity}`, final.requested_action && `Asked for: ${final.requested_action}`]
      .filter(Boolean)
      .join(". ")
      .slice(0, 2000),
  };
  button.disabled = true;
  const r = await api("/cases", { method: "POST", body });
  button.disabled = false;
  if (!r.ok) return toast(r.data.error || "Couldn’t send your report. Please try again.");

  const hadTransfer = Boolean(pending);
  // Cancels the paused transfer and links the case to it, so this payee counts as reported for other customers
  if (hadTransfer && !(await decide("reported", { case_id: r.data.id, ...(data.checkId ? { check_id: data.checkId } : {}) }))) return;
  lastReport = { ref: r.data.ref, transferCancelled: hadTransfer };
  go("reported");
}

// ---------- Router ----------
const view = $("#view");
const appbar = $("#appbar");
let current = "home";

function go(name) {
  const screen = SCREENS[name];
  if (!screen) return;
  current = name;
  closeSheet(true);

  appbar.innerHTML = `
    ${screen.back ? `<button type="button" class="icon-btn" data-go="${screen.back}" aria-label="Back">${icon("back")}</button>` : ""}
    <h1>${typeof screen.title === "function" ? screen.title() : screen.title}</h1>
    <button type="button" class="ollie-pill ${state.on ? "" : "off"}" data-go="security" aria-label="Scam protection ${state.on ? "on" : "off"}">${ollie()}Ollie ${state.on ? "on" : "off"}</button>`;

  view.innerHTML = screen.render();
  view.scrollTop = 0;
  screen.mount?.(view);

  document.querySelectorAll("#tabbar [data-tab]").forEach((t) => {
    if (t.dataset.tab === screen.tab) t.setAttribute("aria-current", "page");
    else t.removeAttribute("aria-current");
  });
  if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
}

function openSheet(sheet) {
  const el = $("#sheet");
  el.innerHTML = sheet.html;
  el.hidden = false;
  $("#sheetBackdrop").hidden = false;
  sheet.mount?.(el);
  el.querySelector("button")?.focus({ preventScroll: true });
}

function closeSheet(silent) {
  $("#sheet").hidden = true;
  $("#sheetBackdrop").hidden = true;
}

$("#sheetBackdrop").addEventListener("click", () => closeSheet());
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

// One click handler for every [data-go] / [data-toast] button in the app
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-go], [data-toast], [data-soon]");
  if (!el) return;
  if (el.dataset.soon !== undefined) return toast("Coming soon");
  if (el.dataset.toast) toast(el.dataset.toast);
  if (el.dataset.go) go(el.dataset.go);
});

// Tab bar icons
document.querySelectorAll("#tabbar [data-icon]").forEach((s) => (s.innerHTML = icon(s.dataset.icon)));

// Load the logged-in customer's account, then start on the screen in the URL (e.g. #scan), or Home
loadAccount().finally(() => go(SCREENS[location.hash.slice(1)] ? location.hash.slice(1) : "home"));
