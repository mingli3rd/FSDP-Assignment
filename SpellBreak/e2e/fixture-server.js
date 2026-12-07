// E2E fixture server: the REAL API (backend/app.js) on port 3000 and the REAL phone app server
// (backend/mobile-server.js) on port 4000, with two things swapped out so every run is the same:
//   - the database: the models are replaced by an in-memory copy, filled by the real seed scripts
//   - OpenAI: AI_MOCK=true, the AI client's own mock mode (privacy masking and the risk rules still run)
// Everything else (routes, login cookie, Joi, multer, Smart Pause, QR rules, case rules) is the real code.
//
// Run: node e2e/fixture-server.js   (from the SpellBreak folder; stop npm run dev first, it uses the same ports)
// POST http://localhost:3000/__e2e/reset puts the data back to the seeded state between tests.
const path = require("path");
const fs = require("fs");
const Module = require("module");

const BACKEND = path.join(__dirname, "..", "backend");
process.chdir(BACKEND); // so dotenv and relative paths behave like npm run dev
process.env.AI_MOCK = "true";
process.env.JWT_SECRET = process.env.JWT_SECRET || "e2e-fixture-secret";
process.env.PORT = process.env.PORT || "3000";
process.env.MOBILE_PORT = process.env.MOBILE_PORT || "4000";

const backendRequire = Module.createRequire(path.join(BACKEND, "app.js"));
const file = (rel) => backendRequire.resolve("./" + rel);
function replace(rel, exportsObject) {
  const filename = file(rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.loaded = true;
  m.exports = exportsObject;
  require.cache[filename] = m;
}

// ---------------------------------------------------------------- in-memory data
const SETTINGS_DEFAULTS = backendRequire("./models/settingsModel").DEFAULTS; // the real defaults
const RISK_LEVEL = { likely_scam: "high", some_signs: "medium", no_common_signs: "low" };
const LEVEL_FROM_RISK = { high: "likely_scam", medium: "some_signs", low: "no_common_signs" };
const daysAgo = (d) => new Date(Date.now() - d * 86400000);
const key = (a) => String(a || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const round2 = (n) => Math.round(n * 100) / 100;

let db = emptyDb();
let snapshot = null;

function emptyDb() {
  return { next: 1, users: [], accounts: {}, payees: [], transfers: [], pauses: [], settings: {}, qr: [], checks: [], cases: [], events: [] };
}
const nextId = () => db.next++;
const userName = (id) => (db.users.find((u) => u.id === id) || {}).name || null;

class InsufficientFundsError extends Error {
  constructor() {
    super("Not enough money in the account");
    this.name = "InsufficientFundsError";
  }
}
function debit(userId, amount) {
  const account = db.accounts[userId];
  if (!account || account.balance < amount) throw new InsufficientFundsError();
  account.balance = round2(account.balance - amount);
}

// The scam library from the real migration file (same parser as test/services/scamLibrary.test.js)
function loadScamLibrary() {
  const sqlText = fs.readFileSync(path.join(__dirname, "..", "database", "migrations", "scrum28_scam_library.sql"), "utf8");
  const values = sqlText.slice(sqlText.indexOf("USING (VALUES"), sqlText.indexOf(") AS source"));
  const str = "N?'((?:[^']|'')*)'";
  const row = new RegExp(`\\(${str},\\s*${str},\\s*${str},\\s*${str},\\s*${str},\\s*${str},\\s*(\\d+)\\)`, "g");
  const un = (s) => s.replace(/''/g, "'");
  return [...values.matchAll(row)].map((m) => ({
    code: un(m[1]),
    name: un(m[2]),
    explanation: un(m[3]),
    channels: m[4].split(",").map((c) => c.trim()).filter(Boolean),
    who_words: JSON.parse(un(m[5])),
    usual_tricks: JSON.parse(un(m[6])),
  }));
}
const SCAM_LIBRARY = loadScamLibrary();

// Same output as models/checkModel.js rowToCheck
function rowToCheck(row) {
  const signals = row.signals ? JSON.parse(row.signals) : {};
  const explanation = row.explanation ? JSON.parse(row.explanation) : {};
  return {
    id: row.id,
    media_type: row.media_type,
    source: row.source,
    text: row.transcript,
    created_at: row.created_at,
    deepfake: signals.deepfake || null,
    result: {
      level: LEVEL_FROM_RISK[row.risk_level],
      confidence: typeof explanation.confidence === "number" ? explanation.confidence : null,
      claimed_identity: explanation.claimed_identity || "",
      requested_action: explanation.requested_action || "",
      tricks: signals.tricks || [],
      extracted: signals.extracted || { links: [], phone_numbers: [], bank_accounts: [] },
      scam_type: row.scam_type,
      ai_indicators: signals.ai_indicators || {},
      safe_actions: explanation.safe_actions || [],
      matched_type: signals.matched_type || null,
      risk: { score: row.ai_score === null ? null : Number(row.ai_score), rules: signals.risk_rules || [], reasons: signals.risk_reasons || [] },
    },
  };
}

// Same columns as models/caseModel.js CASE_SELECT
const caseRow = (c) => ({ ...c, reporter_name: userName(c.reporter_id), assignee_name: userName(c.assigned_to) });
function addEvent(caseId, actorId, type, details, createdAt = new Date()) {
  db.events.push({ id: nextId(), case_id: caseId, actor_user_id: actorId, event_type: type, details: JSON.stringify(details), created_at: createdAt });
}

// ---------------------------------------------------------------- fake models (same function names and return shapes)
replace("models/userModel.js", {
  async createUser(name, email, passwordHash) {
    const id = nextId();
    db.users.push({ id, name, email, password_hash: passwordHash, role: "customer", created_at: new Date() });
    return id;
  },
  async setUserRole(id, role) {
    db.users.find((u) => u.id === id).role = role;
  },
  async getUserAuthByEmail(email) {
    const u = db.users.find((x) => x.email === email);
    return u ? { id: u.id, name: u.name, email: u.email, password_hash: u.password_hash, role: u.role } : null;
  },
  async getUserById(id) {
    const u = db.users.find((x) => x.id === id);
    return u ? { id: u.id, name: u.name, email: u.email, role: u.role, created_at: u.created_at } : null;
  },
});

replace("models/settingsModel.js", {
  DEFAULTS: SETTINGS_DEFAULTS,
  async getSettings(userId) {
    const s = db.settings[userId] || SETTINGS_DEFAULTS;
    return { ...s, features: { ...s.features } };
  },
  async saveSettings(userId, settings) {
    db.settings[userId] = { ...settings, features: { ...settings.features } };
    return settings;
  },
});

replace("models/demoSeedModel.js", {
  async resetDemoAccount(userId, data) {
    db.accounts[userId] = { user_id: userId, account_name: data.account_name, balance: data.balance };
    db.payees = db.payees.filter((p) => p.user_id !== userId);
    db.transfers = db.transfers.filter((t) => t.user_id !== userId);
    data.payees.forEach((p) => db.payees.push({ id: nextId(), user_id: userId, payee_name: p.payee_name, payee_account: p.payee_account, added_at: daysAgo(p.days_ago) }));
    data.transfers.forEach((t) =>
      db.transfers.push({ id: nextId(), user_id: userId, payee_name: t.payee_name, payee_account: t.payee_account, amount: t.amount, status: "completed", created_at: daysAgo(t.days_ago) })
    );
  },
  async addPayeeReport(reporterId, report) {
    const transferId = nextId();
    db.transfers.push({ id: transferId, user_id: reporterId, payee_name: report.payee_name, payee_account: report.payee_account, amount: report.amount, status: "cancelled", created_at: daysAgo(4) });
    const id = nextId();
    db.cases.push({
      id, reporter_id: reporterId, assigned_to: null, check_id: null, transfer_id: transferId, status: "in_review", priority: "high",
      summary: report.summary, risk_score: 88, amount: report.amount, amount_note: report.amount_note, scam_type: "Impersonation",
      looks_like: "Deepfake boss", source: "Extension, Smart Pause", evidence: report.evidence, signals: JSON.stringify(report.signals),
      resolution: null, created_at: daysAgo(4), updated_at: daysAgo(4),
    });
    addEvent(id, reporterId, "created", { action: "report", note: "Customer sent this case to OCBC" }, daysAgo(4));
    return true;
  },
});

replace("models/transferModel.js", {
  InsufficientFundsError,
  async getAccount(userId) {
    return db.accounts[userId] ? { ...db.accounts[userId] } : null;
  },
  async openAccount(userId, openingBalance) {
    if (!db.accounts[userId]) db.accounts[userId] = { user_id: userId, account_name: "360 Account", balance: openingBalance };
  },
  async getSavedPayees(userId) {
    return db.payees.filter((p) => p.user_id === userId).map((p) => ({ ...p }));
  },
  async savePayee(userId, payeeName, payeeAccount) {
    const p = { id: nextId(), user_id: userId, payee_name: payeeName, payee_account: payeeAccount, added_at: new Date() };
    db.payees.push(p);
    return { ...p };
  },
  async getTransferHistory(userId, days) {
    return db.transfers.filter((t) => t.user_id === userId && t.status === "completed" && t.created_at > daysAgo(days)).map((t) => ({ ...t }));
  },
  async hasPaidPayee(userId, accountKey) {
    return db.transfers.some((t) => t.user_id === userId && t.status === "completed" && key(t.payee_account) === accountKey);
  },
  async getRecentTransfers(userId, limit) {
    return db.transfers
      .filter((t) => t.user_id === userId)
      .sort((a, b) => b.created_at - a.created_at || b.id - a.id)
      .slice(0, limit)
      .map((t) => ({ ...t }));
  },
  async countReportsForAccount(accountKey, excludeUserId) {
    const reporters = db.cases
      .filter((c) => c.reporter_id !== excludeUserId && c.transfer_id && c.resolution !== "released")
      .filter((c) => key((db.transfers.find((t) => t.id === c.transfer_id) || {}).payee_account) === accountKey)
      .map((c) => c.reporter_id);
    return new Set(reporters).size;
  },
  async createTransfer(userId, transfer, status, pauseReasons = []) {
    if (status === "completed") debit(userId, transfer.amount);
    const id = nextId();
    db.transfers.push({ id, user_id: userId, payee_name: transfer.payee_name, payee_account: transfer.payee_account, amount: transfer.amount, status, created_at: new Date() });
    if (status === "paused") db.pauses.push({ id: nextId(), transfer_id: id, reasons: pauseReasons, paused_at: new Date(), user_action: null, resolved_at: null });
    return id;
  },
  async getTransferForUser(transferId, userId) {
    const t = db.transfers.find((x) => x.id === Number(transferId) && x.user_id === userId);
    return t ? { ...t } : null;
  },
  async recordPauseDecision(transferId, userId, action, newStatus, resolved, links = {}) {
    const t = db.transfers.find((x) => x.id === transferId && x.user_id === userId && x.status === "paused");
    if (!t) return false;
    if (newStatus === "completed") debit(userId, t.amount);
    t.status = newStatus;
    const pause = db.pauses.filter((p) => p.transfer_id === transferId).pop();
    if (pause) Object.assign(pause, { user_action: action, resolved_at: resolved ? new Date() : null });
    if (links.caseId) {
      const c = db.cases.find((x) => x.id === links.caseId && x.reporter_id === userId);
      if (c) c.transfer_id = transferId;
    }
    return true;
  },
});

replace("models/qrModel.js", {
  async createQrCheck(userId, data) {
    const id = nextId();
    db.qr.push({ id, user_id: userId, ...data, amount: data.amount || null, purpose: null, user_action: null, transfer_id: null, case_id: null, created_at: new Date() });
    return id;
  },
  async getQrCheck(id, userId) {
    const r = db.qr.find((x) => x.id === Number(id) && x.user_id === userId);
    return r ? { ...r } : null;
  },
  async setPurpose(id, userId, purpose, verdict, verdictCode) {
    const r = db.qr.find((x) => x.id === id && x.user_id === userId && !x.user_action);
    if (!r) return false;
    Object.assign(r, { purpose, verdict, verdict_code: verdictCode });
    return true;
  },
  async recordDecision(id, userId, action, links = {}) {
    const r = db.qr.find((x) => x.id === id && x.user_id === userId && !x.user_action);
    if (!r) return false;
    Object.assign(r, { user_action: action, transfer_id: links.transferId || null, case_id: links.caseId || null, decided_at: new Date() });
    return true;
  },
  async countQrReports(accountKey, excludeUserId) {
    const reporters = db.qr
      .filter((r) => r.user_action === "reported" && r.user_id !== excludeUserId && key(r.payee_account) === accountKey)
      .filter((r) => (db.cases.find((c) => c.id === r.case_id) || {}).resolution !== "released")
      .map((r) => r.user_id);
    return new Set(reporters).size;
  },
});

replace("models/checkModel.js", {
  async createCheck({ userId, mediaType, source, maskedText, result, deepfake = null }) {
    const id = nextId();
    db.checks.push({
      id, user_id: userId, media_type: mediaType, source: source || null, transcript: maskedText || null,
      ai_score: result.risk ? result.risk.score : Math.round(result.confidence * 100),
      risk_level: RISK_LEVEL[result.level], scam_type: result.scam_type,
      signals: JSON.stringify({
        tricks: result.tricks, extracted: result.extracted, ai_indicators: result.ai_indicators,
        risk_rules: result.risk ? result.risk.rules : [], risk_reasons: result.risk ? result.risk.reasons : [],
        matched_type: result.match ? { code: result.match.code, strength: result.match.strength } : null,
        deepfake: deepfake ? { provider: deepfake.provider, videoScore: deepfake.videoScore, videoLevel: deepfake.videoLevel, imageScore: deepfake.imageScore } : null,
      }),
      explanation: JSON.stringify({ claimed_identity: result.claimed_identity, requested_action: result.requested_action, safe_actions: result.safe_actions, confidence: result.confidence }),
      created_at: new Date(),
    });
    return id;
  },
  async getChecksByUser(userId) {
    return db.checks.filter((c) => c.user_id === userId).sort((a, b) => b.id - a.id).slice(0, 50).map(rowToCheck);
  },
  async getCheckById(checkId, userId) {
    const row = db.checks.find((c) => c.id === Number(checkId) && c.user_id === userId);
    return row ? rowToCheck(row) : null;
  },
});

replace("models/caseModel.js", {
  async createCase(reporterId, data, priority) {
    const id = nextId();
    db.cases.push({
      id, reporter_id: reporterId, assigned_to: null, check_id: data.check_id || null, transfer_id: null, status: "new", priority,
      summary: data.summary || null, risk_score: data.risk_score, amount: data.amount === undefined ? null : data.amount,
      amount_note: data.amount_note || null, scam_type: data.scam_type, looks_like: data.looks_like, source: data.source,
      evidence: data.evidence, signals: JSON.stringify(data.signals || []), resolution: null, created_at: new Date(), updated_at: new Date(),
    });
    addEvent(id, reporterId, "created", { action: "report", note: "Customer sent this case to OCBC" });
    return id;
  },
  async getCaseIdForCheck(checkId, reporterId) {
    const c = db.cases.filter((x) => x.check_id === checkId && x.reporter_id === reporterId).sort((a, b) => a.id - b.id)[0];
    return c ? c.id : null;
  },
  async listCasesByReporter(reporterId) {
    return db.cases.filter((c) => c.reporter_id === reporterId).sort((a, b) => b.created_at - a.created_at || b.id - a.id).map(caseRow);
  },
  async getCaseForReporter(id, reporterId) {
    const c = db.cases.find((x) => x.id === id && x.reporter_id === reporterId);
    return c ? caseRow(c) : null;
  },
  async getCaseTimelineSources(caseId) {
    const c = db.cases.find((x) => x.id === caseId) || {};
    const check = db.checks.find((x) => x.id === c.check_id);
    const transfer = db.transfers.find((x) => x.id === c.transfer_id);
    const pause = transfer ? db.pauses.filter((p) => p.transfer_id === transfer.id).pop() : null;
    return {
      check_at: check ? check.created_at : null, media_type: check ? check.media_type : null, risk_level: check ? check.risk_level : null,
      transfer_amount: transfer ? transfer.amount : null, payee_name: transfer ? transfer.payee_name : null,
      paused_at: pause ? pause.paused_at : null, user_action: pause ? pause.user_action : null, resolved_at: pause ? pause.resolved_at : null,
    };
  },
  async listCases() {
    return [...db.cases]
      .sort((a, b) => (a.status === "closed") - (b.status === "closed") || b.risk_score - a.risk_score || (b.amount || 0) - (a.amount || 0) || b.created_at - a.created_at)
      .slice(0, 500)
      .map(caseRow);
  },
  async getTriageSeconds() {
    return db.cases
      .map((c) => {
        const first = db.events.filter((e) => e.case_id === c.id && ["status_change", "escalated"].includes(e.event_type)).sort((a, b) => a.created_at - b.created_at)[0];
        return first ? Math.round((first.created_at - c.created_at) / 1000) : null;
      })
      .filter((s) => s !== null);
  },
  async getCaseById(id) {
    const c = db.cases.find((x) => x.id === Number(id));
    return c ? caseRow(c) : null;
  },
  async getCaseEvents(caseId) {
    return db.events
      .filter((e) => e.case_id === Number(caseId))
      .sort((a, b) => a.created_at - b.created_at || a.id - b.id)
      .map((e) => ({ id: e.id, event_type: e.event_type, details: e.details, created_at: e.created_at, actor_name: userName(e.actor_user_id) }));
  },
  async applyAction(caseId, employeeId, plan) {
    const c = db.cases.find((x) => x.id === Number(caseId));
    if (!c) return { conflict: true };
    if (plan.event !== "note") {
      if (c.status !== plan.from) return { conflict: true };
      Object.assign(c, { status: plan.to, resolution: plan.resolution, assigned_to: c.assigned_to || employeeId });
    }
    c.updated_at = new Date();
    addEvent(c.id, employeeId, plan.event, plan.details);
    return { conflict: false };
  },
});

replace("models/scamTypeModel.js", {
  async getAllScamTypes() {
    return SCAM_LIBRARY.map((t) => ({ ...t }));
  },
});

replace("models/deepfakeCacheModel.js", {
  async get() {
    return null;
  },
  async set() {},
});

// ---------------------------------------------------------------- seed with the real seed scripts, then start
function waitFor(test, label) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (test()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > 20000) {
        clearInterval(timer);
        reject(new Error(`Seeding timed out: ${label}`));
      }
    }, 50);
  });
}

async function seed() {
  const silent = console.log;
  console.log = () => {};
  backendRequire("./scripts/seedDemoUsers.js"); // Alex Lim, and the staff account Nur Aisyah
  await waitFor(() => db.users.some((u) => u.role === "employee"), "staff account");
  backendRequire("./scripts/seedSmartPause.js"); // Jason and Alex's accounts, history, and the Apex Trading report
  await waitFor(() => db.cases.length > 0 && db.accounts[db.users.find((u) => u.email === "alex.lim@spellbreak.test").id], "Smart Pause data");
  console.log = silent;
}

async function main() {
  await seed();
  snapshot = structuredClone(db);

  const app = backendRequire("./app.js");
  // Test-only route, added on top of the real app (never in app.js)
  app.post("/__e2e/reset", (req, res) => {
    db = structuredClone(snapshot);
    backendRequire("./services/loginAttempts").reset(); // no login locks carried between tests
    res.json({ ok: true });
  });
  app.get("/__e2e/state", (req, res) => {
    res.json({ users: db.users.map(({ password_hash, ...u }) => u), accounts: db.accounts, cases: db.cases.length, qr: db.qr, transfers: db.transfers.slice(-5) });
  });

  await new Promise((resolve) => app.listen(Number(process.env.PORT), resolve));
  backendRequire("./mobile-server.js");
  console.log(`E2E fixture ready: platform http://localhost:${process.env.PORT}, phone http://localhost:${process.env.MOBILE_PORT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
