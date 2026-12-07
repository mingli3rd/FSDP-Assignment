// Integration tests: the real app.js (routes, cookie + JWT auth, Joi validation, multer, controllers,
// Smart Pause / QR / case rules) answering real HTTP requests on a random port.
// Only what sits outside the API is replaced: the database (models + mssql), password hashing and the AI.
//
// Run: npm test -- test/integration
jest.mock("mssql");
jest.mock("bcrypt", () => ({ hash: jest.fn(), compare: jest.fn() }));
jest.mock("../../models/userModel");
jest.mock("../../models/transferModel");
jest.mock("../../models/settingsModel");
jest.mock("../../models/qrModel");
jest.mock("../../models/caseModel");
jest.mock("../../models/checkModel");
jest.mock("../../models/scamTypeModel");
jest.mock("../../models/deepfakeCacheModel");
jest.mock("../../services/ai/agents");
jest.mock("../../services/deepfake/detect");
jest.mock("../../services/deepfake/frames");

const SECRET = "integration-test-secret";
process.env.JWT_SECRET = SECRET;

const sql = require("mssql");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const userModel = require("../../models/userModel");
const transferModel = require("../../models/transferModel");
const settingsModel = require("../../models/settingsModel");
const qrModel = require("../../models/qrModel");
const caseModel = require("../../models/caseModel");
const checkModel = require("../../models/checkModel");
const scamTypeModel = require("../../models/scamTypeModel");
const agents = require("../../services/ai/agents");
const { AiNotConfiguredError } = require("../../services/ai/openaiClient");
const { paynowQr } = require("../helpers/paynowQr");
const loginAttempts = require("../../services/loginAttempts");
const app = require("../../app");

const JASON = { id: 7, email: "jason.tan@spellbreak.test", role: "customer" };
const STAFF = { id: 1, email: "staff@spellbreak.test", role: "employee" };

let server;
let base;

beforeAll(
  () =>
    new Promise((resolve) => {
      server = app.listen(0, () => {
        base = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    })
);

afterAll(
  () =>
    new Promise((resolve) => {
      server.closeAllConnections(); // fetch keeps connections open; close them so Jest can finish
      server.close(resolve);
    })
);

const cookieFor = (user, secret = SECRET, options = { expiresIn: "1h" }) => `token=${jwt.sign(user, secret, options)}`;

// Sends one request like the browser does (JSON or a FormData upload), as a user or logged out
async function api(method, path, { as, body, cookie, rawBody, contentType } = {}) {
  const headers = {};
  if (as) headers.cookie = cookieFor(as);
  if (cookie) headers.cookie = cookie;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
    headers["content-type"] = contentType || "application/json";
  } else if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["content-type"] = "application/json";
  }
  const res = await fetch(base + path, { method, headers, body: payload });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch (e) {
    // not JSON: kept as text so a test can say so
  }
  return { status: res.status, data, headers: res.headers };
}

const daysAgo = (d) => new Date(Date.now() - d * 86400000);
const MUM = { id: 1, payee_name: "Mum", payee_account: "120-45678-9", added_at: daysAgo(400) };
const HISTORY = [2, 32, 63, 93, 124, 154].map((d) => ({ payee_name: "Mum", payee_account: "120-45678-9", amount: 500, created_at: daysAgo(d) }));
const SETTINGS_ON = {
  extension_on: true,
  features: { pause: true, spellbreak: true, qr: true, login: true, statement: true, second_session: false },
  pause_threshold: 2,
};

beforeEach(() => {
  jest.clearAllMocks();
  loginAttempts.reset();
  transferModel.getAccount.mockResolvedValue({ user_id: 7, account_name: "360 Account", balance: 30850.4 });
  transferModel.getTransferHistory.mockResolvedValue(HISTORY);
  transferModel.getSavedPayees.mockResolvedValue([MUM]);
  transferModel.getRecentTransfers.mockResolvedValue([]);
  transferModel.countReportsForAccount.mockResolvedValue(0);
  transferModel.hasPaidPayee.mockResolvedValue(false);
  transferModel.createTransfer.mockResolvedValue(55);
  transferModel.savePayee.mockResolvedValue({ id: 9 });
  settingsModel.getSettings.mockResolvedValue(SETTINGS_ON);
  qrModel.countQrReports.mockResolvedValue(0);
  qrModel.createQrCheck.mockResolvedValue(31);
  qrModel.setPurpose.mockResolvedValue(true);
  qrModel.recordDecision.mockResolvedValue(true);
  caseModel.createCase.mockResolvedValue(101);
});

// ===================== AUTH =====================
describe("auth over HTTP", () => {
  // AC: Customers and staff log in once and stay logged in through an HTTP-only "token" cookie
  // Behavior: POST /api/auth/login → JWT set as an HttpOnly cookie → that cookie on GET /api/auth/me returns the user
  // @lane: integration
  // @dependency: authController, authMiddleware, jsonwebtoken, cookie-parser (userModel and bcrypt replaced)
  test("login sets an HttpOnly cookie that /api/auth/me then accepts", async () => {
    userModel.getUserAuthByEmail.mockResolvedValue({ id: 7, name: "Jason Tan", email: JASON.email, password_hash: "h", role: "customer" });
    bcrypt.compare.mockResolvedValue(true);
    userModel.getUserById.mockResolvedValue({ id: 7, name: "Jason Tan", email: JASON.email, role: "customer" });

    const login = await api("POST", "/api/auth/login", { body: { email: JASON.email, password: "Demo@1234" } });
    const setCookie = login.headers.get("set-cookie");

    expect(login.status).toBe(200);
    expect(login.data.user).toEqual({ id: 7, name: "Jason Tan", email: JASON.email, role: "customer" });
    expect(setCookie).toMatch(/^token=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const me = await api("GET", "/api/auth/me", { cookie: setCookie.split(";")[0] });
    expect(me.status).toBe(200);
    expect(me.data.email).toBe(JASON.email);
    expect(userModel.getUserById).toHaveBeenCalledWith(7);
  });

  // AC: A session only counts if the server signed it and it hasn't expired
  // Behavior: missing, forged or expired token → 401 JSON error, the user isn't loaded
  // @lane: integration
  // @dependency: authMiddleware, jsonwebtoken
  test("no cookie, a forged token and an expired token all get 401", async () => {
    const none = await api("GET", "/api/auth/me");
    const forged = await api("GET", "/api/auth/me", { cookie: cookieFor({ ...JASON, role: "employee" }, "attacker-secret") });
    const expired = await api("GET", "/api/auth/me", { cookie: cookieFor(JASON, SECRET, { expiresIn: -10 }) });

    expect(none.status).toBe(401);
    expect(none.data).toEqual({ error: "Not authenticated. Please log in." });
    expect(forged.status).toBe(401);
    expect(expired.status).toBe(401);
    expect(userModel.getUserById).not.toHaveBeenCalled();
  });

  // AC: Registration rejects bad input and never stores the plain password
  // Behavior: POST /api/auth/register → Joi validation → bcrypt hash → createUser(hash)
  // @lane: integration
  // @dependency: authValidation, authController (userModel and bcrypt replaced)
  test("register validates, then stores only the hash", async () => {
    const bad = await api("POST", "/api/auth/register", { body: { name: "A", email: "nope", password: "123" } });
    expect(bad.status).toBe(400);
    expect(userModel.createUser).not.toHaveBeenCalled();

    userModel.getUserAuthByEmail.mockResolvedValue(null);
    bcrypt.hash.mockResolvedValue("$2b$10$hashed");
    userModel.createUser.mockResolvedValue(12);
    const ok = await api("POST", "/api/auth/register", { body: { name: "New Customer", email: "new@spellbreak.test", password: "Demo@1234" } });

    expect(ok.status).toBe(201);
    expect(userModel.createUser).toHaveBeenCalledWith("New Customer", "new@spellbreak.test", "$2b$10$hashed");
  });

  // AC: Nobody can make themselves staff by registering
  // Behavior: POST /api/auth/register with role: "employee" → 400, nothing saved
  // @lane: integration
  // @dependency: authValidation
  test("register refuses a role sent from the browser", async () => {
    const res = await api("POST", "/api/auth/register", { body: { name: "Mallory", email: "m@spellbreak.test", password: "Demo@1234", role: "employee" } });
    expect(res.status).toBe(400);
    expect(userModel.createUser).not.toHaveBeenCalled();
  });

  // AC: Logging out ends the session in the browser
  // Behavior: POST /api/auth/logout → Set-Cookie clears "token"
  // @lane: integration
  // @dependency: authController
  test("logout clears the token cookie", async () => {
    const res = await api("POST", "/api/auth/logout", { as: JASON });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/^token=;.*Expires=Thu, 01 Jan 1970/i);
  });
});

// ===================== SECURITY HARDENING =====================
describe("security hardening", () => {
  // AC: After 5 wrong passwords the account's email is locked for 15 minutes, even for the right password
  // Behavior: 4 × 401 → 5th wrong password 429 with Retry-After → right password still 429, no cookie
  // @lane: integration
  // @dependency: authController, loginAttempts (userModel and bcrypt replaced)
  test("5 wrong passwords lock the login for 15 minutes", async () => {
    userModel.getUserAuthByEmail.mockResolvedValue({ id: 7, name: "Jason Tan", email: JASON.email, password_hash: "h", role: "customer" });
    bcrypt.compare.mockResolvedValue(false);
    const statuses = [];
    let last;
    for (let i = 0; i < 5; i += 1) {
      last = await api("POST", "/api/auth/login", { body: { email: JASON.email, password: "Wrong" + i } });
      statuses.push(last.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    expect(last.headers.get("retry-after")).toBe("900");
    expect(last.data.error).toContain("try again in 15 minutes");

    bcrypt.compare.mockResolvedValue(true);
    const right = await api("POST", "/api/auth/login", { body: { email: JASON.email, password: "Demo@1234" } });
    expect(right.status).toBe(429);
    expect(right.headers.get("set-cookie")).toBeNull();
  });

  // AC: Every response tells the browser not to frame the page or guess file types, and doesn't name the server software
  // Behavior: API JSON, a static page and a JSON error all carry the security headers; no X-Powered-By
  // @lane: integration
  // @dependency: securityHeaders, app.js
  test("security headers are on pages, API answers and errors", async () => {
    scamTypeModel.getAllScamTypes.mockResolvedValue([]);
    for (const path of ["/api/scam-types", "/login.html", "/api/does-not-exist", "/api/account"]) {
      const res = await api("GET", path);
      expect(`${path} ${res.headers.get("x-frame-options")}`).toBe(`${path} DENY`);
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-powered-by")).toBeNull();
    }
  });

  // AC: In production the login cookie is only ever sent over HTTPS
  // Behavior: NODE_ENV=production → Set-Cookie has Secure; otherwise it doesn't (so localhost keeps working)
  // @lane: integration
  // @dependency: authController
  test("the token cookie is Secure in production only", async () => {
    userModel.getUserAuthByEmail.mockResolvedValue({ id: 7, name: "Jason Tan", email: JASON.email, password_hash: "h", role: "customer" });
    bcrypt.compare.mockResolvedValue(true);
    const before = process.env.NODE_ENV;
    try {
      delete process.env.NODE_ENV;
      const dev = await api("POST", "/api/auth/login", { body: { email: JASON.email, password: "Demo@1234" } });
      process.env.NODE_ENV = "production";
      const prod = await api("POST", "/api/auth/login", { body: { email: JASON.email, password: "Demo@1234" } });
      expect(dev.headers.get("set-cookie")).not.toMatch(/Secure/i);
      expect(prod.headers.get("set-cookie")).toMatch(/; Secure/i);
    } finally {
      if (before === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = before;
    }
  });
});

// ===================== ACCESS CONTROL =====================
const CUSTOMER_ROUTES = [
  ["GET", "/api/account"],
  ["POST", "/api/transfers/check"],
  ["POST", "/api/transfers"],
  ["POST", "/api/transfers/1/decision"],
  ["GET", "/api/settings"],
  ["PUT", "/api/settings"],
  ["POST", "/api/qr/check"],
  ["PUT", "/api/qr/1/purpose"],
  ["POST", "/api/qr/1/decision"],
  ["POST", "/api/checks"],
  ["POST", "/api/checks/media"],
  ["GET", "/api/checks/mine"],
  ["GET", "/api/checks/1"],
  ["POST", "/api/cases/from-check"],
  ["GET", "/api/cases/mine"],
  ["GET", "/api/cases/1"],
];
const STAFF_ROUTES = [
  ["GET", "/api/employee/cases"],
  ["GET", "/api/employee/cases/1"],
  ["POST", "/api/employee/cases/1/actions"],
];

describe("access control on every protected route", () => {
  // AC: Every customer and staff route needs a login
  // Behavior: each protected route without a cookie → 401, and no model is called
  // @lane: integration
  // @dependency: app.js route table, authMiddleware
  test("all protected routes return 401 when logged out", async () => {
    for (const [method, path] of [...CUSTOMER_ROUTES, ...STAFF_ROUTES]) {
      const res = await api(method, path, { body: method === "GET" ? undefined : {} });
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 401`);
    }
    expect(transferModel.getAccount).not.toHaveBeenCalled();
    expect(caseModel.listCases).not.toHaveBeenCalled();
  });

  // AC: Staff accounts only use the staff portal; customers can't open the triage dashboard
  // Behavior: staff token on customer routes → 403; customer token on staff routes → 403
  // @lane: integration
  // @dependency: app.js route table, requireCustomer, requireEmployee
  test("staff get 403 on customer routes and customers get 403 on staff routes", async () => {
    for (const [method, path] of CUSTOMER_ROUTES) {
      const res = await api(method, path, { as: STAFF, body: method === "GET" ? undefined : {} });
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
    }
    for (const [method, path] of STAFF_ROUTES) {
      const res = await api(method, path, { as: JASON, body: method === "GET" ? undefined : {} });
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
    }
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
    expect(caseModel.applyAction).not.toHaveBeenCalled();
  });

  // AC: The scam library is public (it holds no personal data)
  // Behavior: GET /api/scam-types logged out → 200 list
  // @lane: integration
  // @dependency: scamTypeController (scamTypeModel replaced)
  test("the scam library works without logging in", async () => {
    scamTypeModel.getAllScamTypes.mockResolvedValue([
      { code: "voice_clone", name: "Voice clone call", explanation: "x", channels: ["Phone call"], who_words: [], usual_tricks: [] },
    ]);
    const res = await api("GET", "/api/scam-types");
    expect(res.status).toBe(200);
    expect(res.data[0].code).toBe("voice_clone");
  });
});

// ===================== VALIDATION AND ERRORS =====================
describe("bad input and server errors", () => {
  // AC: Invalid transfers are refused before anything is saved
  // Behavior: POST /api/transfers with a bad body → 400 { error } → no transfer, no payee saved
  // @lane: integration
  // @dependency: transferValidation, transferController
  test("a bad transfer is refused with 400 and nothing is saved", async () => {
    const res = await api("POST", "/api/transfers", { as: JASON, body: { payee_name: "", payee_account: "abc", amount: -1 } });
    expect(res.status).toBe(400);
    expect(res.data.error).toContain("Payee name is required");
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
    expect(transferModel.savePayee).not.toHaveBeenCalled();
  });

  // AC: Settings only take the values the Extension page offers
  // Behavior: PUT /api/settings { pause_threshold: 9 } → 400 → nothing saved
  // @lane: integration
  // @dependency: settingsValidation, settingsController
  test("an out-of-range setting is refused", async () => {
    const res = await api("PUT", "/api/settings", { as: JASON, body: { pause_threshold: 9 } });
    expect(res.status).toBe(400);
    expect(settingsModel.saveSettings).not.toHaveBeenCalled();
  });

  // AC: Ids in the URL must be positive whole numbers
  // Behavior: non-numeric ids → 400 before the database is asked
  // @lane: integration
  // @dependency: caseValidation, qrValidation, transferValidation
  test("bad ids in the URL get 400", async () => {
    expect((await api("GET", "/api/cases/abc", { as: JASON })).status).toBe(400);
    expect((await api("PUT", "/api/qr/0/purpose", { as: JASON, body: { purpose: "gov" } })).status).toBe(400);
    expect((await api("POST", "/api/transfers/x/decision", { as: JASON, body: { action: "cancelled" } })).status).toBe(400);
    expect((await api("POST", "/api/employee/cases/1/actions", { as: STAFF, body: { action: "delete" } })).status).toBe(400);
    expect(caseModel.getCaseForReporter).not.toHaveBeenCalled();
    expect(qrModel.getQrCheck).not.toHaveBeenCalled();
  });

  // AC: Errors come back as JSON { error } so every page can show them (CLAUDE.md)
  // Behavior: a body that isn't valid JSON → 400 JSON error, not Express's HTML error page
  // @lane: integration
  // @dependency: app.js error handler, express.json
  test("a broken JSON body gets a JSON 400", async () => {
    const res = await api("POST", "/api/transfers", { as: JASON, rawBody: '{"amount": 5,' });
    expect(res.status).toBe(400);
    expect(res.data).toEqual({ error: expect.any(String) });
  });

  // AC: Errors come back as JSON { error }
  // Behavior: an /api path that doesn't exist → 404 JSON error
  // @lane: integration
  // @dependency: app.js
  test("an unknown API route gets a JSON 404", async () => {
    const res = await api("GET", "/api/does-not-exist", { as: JASON });
    expect(res.status).toBe(404);
    expect(res.data).toEqual({ error: expect.any(String) });
  });

  // AC: Only images can be uploaded for a screenshot check
  // Behavior: POST /api/checks (multipart) with a text file → multer filter → 400 → the AI is never called
  // @lane: integration
  // @dependency: uploadImage (real multer), checkValidation
  test("a non-image upload is refused before the AI runs", async () => {
    const form = new FormData();
    form.append("mode", "image");
    form.append("file", new Blob(["not an image"], { type: "text/plain" }), "notes.txt");
    const res = await api("POST", "/api/checks", { as: JASON, body: form });
    expect(res.status).toBe(400);
    expect(res.data.error).toBe("Only PNG, JPG, WEBP or GIF images can be checked.");
    expect(agents.analyze).not.toHaveBeenCalled();
  });

  // AC: When the AI key isn't set up, the customer is told clearly
  // Behavior: POST /api/checks text → AiNotConfiguredError → 503 JSON
  // @lane: integration
  // @dependency: checkValidation, checkController (agents replaced)
  test("the AI not being set up gives 503, and an AI failure gives 502", async () => {
    const form = () => {
      const f = new FormData();
      f.append("mode", "text");
      f.append("text", "Hi mum, new number. Can you transfer S$800 now?");
      return f;
    };
    agents.analyze.mockRejectedValueOnce(new AiNotConfiguredError());
    const notSetUp = await api("POST", "/api/checks", { as: JASON, body: form() });
    agents.analyze.mockRejectedValueOnce(new Error("timeout"));
    const failed = await api("POST", "/api/checks", { as: JASON, body: form() });

    expect(notSetUp.status).toBe(503);
    expect(failed.status).toBe(502);
    expect(checkModel.createCheck).not.toHaveBeenCalled();
  });

  // AC: A database failure returns a clear JSON 500, never a crash or a stack trace
  // Behavior: model rejects → controller catch → 500 { error }
  // @lane: integration
  // @dependency: transferController, settingsController, caseController
  test("database failures give JSON 500s", async () => {
    transferModel.getAccount.mockRejectedValue(new Error("Login failed for user 'sa'"));
    settingsModel.getSettings.mockRejectedValue(new Error("ETIMEOUT"));
    caseModel.listCases.mockRejectedValue(new Error("ETIMEOUT"));

    const account = await api("GET", "/api/account", { as: JASON });
    const settings = await api("GET", "/api/settings", { as: JASON });
    const cases = await api("GET", "/api/employee/cases", { as: STAFF });

    [account, settings, cases].forEach((res) => {
      expect(res.status).toBe(500);
      expect(typeof res.data.error).toBe("string");
      expect(JSON.stringify(res.data)).not.toContain("Login failed");
    });
  });

  // AC: The public health check doesn't reveal database details
  // Behavior: GET /api/health with the database down → 500 with a generic message
  // @lane: integration
  // @dependency: app.js health route (mssql replaced)
  test("the health check hides the database error", async () => {
    sql.connect.mockRejectedValue(new Error("Failed to connect to DESKTOP-ABC123\\SQLEXPRESS:1433"));
    const res = await api("GET", "/api/health");
    expect(res.status).toBe(500);
    expect(res.data.status).toBe("error");
    expect(JSON.stringify(res.data)).not.toContain("DESKTOP-ABC123");
  });
});

// ===================== SMART PAUSE (SCRUM-19) =====================
describe("Smart Pause through the API", () => {
  // AC: An unusual transfer to a new payee is paused with reasons from the customer's own history
  // Behavior: POST /api/transfers → smartPause.assessForUser (real rules) → saved as "paused" → decision "proceeded" completes it
  // @lane: integration
  // @dependency: transferValidation, transferController, smartPause (transferModel and settingsModel replaced)
  test("a large transfer to a new payee is paused, then the customer goes ahead", async () => {
    const res = await api("POST", "/api/transfers", { as: JASON, body: { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000 } });

    expect(res.status).toBe(201);
    expect(res.data.transfer.status).toBe("paused");
    expect(res.data.transfer.payee_account).toBe("••• 3456");
    expect(res.data.smart_pause.reasons.length).toBeGreaterThanOrEqual(2);
    expect(transferModel.createTransfer).toHaveBeenCalledWith(7, expect.objectContaining({ amount: 20000 }), "paused", res.data.smart_pause.reasons);

    transferModel.getTransferForUser.mockResolvedValue({ id: 55, payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000, status: "paused" });
    transferModel.recordPauseDecision.mockResolvedValue(true);
    const decided = await api("POST", "/api/transfers/55/decision", { as: JASON, body: { action: "proceeded" } });

    expect(decided.status).toBe(200);
    expect(decided.data.transfer.status).toBe("completed");
    expect(transferModel.getTransferForUser).toHaveBeenCalledWith(55, 7);
  });

  // AC: Normal payments go straight through
  // Behavior: POST /api/transfers to a saved payee for the usual amount → "completed"
  // @lane: integration
  // @dependency: transferController, smartPause
  test("the usual payment to a saved payee goes straight through", async () => {
    const res = await api("POST", "/api/transfers", { as: JASON, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 500 } });
    expect(res.status).toBe(201);
    expect(res.data.transfer.status).toBe("completed");
    expect(res.data.balance).toBe(30350.4);
    expect(transferModel.savePayee).not.toHaveBeenCalled();
  });

  // AC: A customer can only decide on their own paused transfer
  // Behavior: decision on another customer's transfer → model finds nothing for this user → 404
  // @lane: integration
  // @dependency: transferController
  test("deciding on someone else's transfer gives 404", async () => {
    transferModel.getTransferForUser.mockResolvedValue(null);
    const res = await api("POST", "/api/transfers/99/decision", { as: JASON, body: { action: "proceeded" } });
    expect(res.status).toBe(404);
    expect(transferModel.recordPauseDecision).not.toHaveBeenCalled();
  });
});

// ===================== QR PAYMENT CHECK (SCRUM-49) =====================
const URA_FINE = paynowQr({ type: "mobile", proxy: "+6591234567", name: "TAN AH KOW", amount: "180.00", reference: "URA-PARKING-1182" });

function savedQr(payload, extra = {}) {
  return { id: 31, user_id: 7, payload, purpose: null, user_action: null, verdict: "ask", verdict_code: "purpose", protection_on: true, ...extra };
}

describe("QR payment check through the API", () => {
  // AC: A "government fine" QR that pays a personal account is flagged, and reporting it makes a real case
  // Behavior: check → purpose "gov" → pause verdict → report → case built on the server with its own risk score
  // @lane: integration
  // @dependency: qrValidation, qrController, qrCheck, caseReport, caseRules (qrModel, transferModel, caseModel replaced)
  test("fake URA fine: check, say it's a fine, then report it", async () => {
    const check = await api("POST", "/api/qr/check", { as: JASON, body: { payload: URA_FINE } });
    expect(check.status).toBe(201);
    expect(check.data.verdict.verdict).toBe("ask");
    expect(JSON.stringify(check.data)).not.toContain("6591234567"); // the full mobile number is never sent back

    qrModel.getQrCheck.mockResolvedValue(savedQr(URA_FINE));
    const purpose = await api("PUT", "/api/qr/31/purpose", { as: JASON, body: { purpose: "gov" } });
    expect(purpose.status).toBe(200);
    expect(purpose.data.verdict).toMatchObject({ verdict: "pause", code: "personal_for_government" });

    qrModel.getQrCheck.mockResolvedValue(savedQr(URA_FINE, { purpose: "gov", verdict: "pause", verdict_code: "personal_for_government" }));
    const report = await api("POST", "/api/qr/31/decision", { as: JASON, body: { action: "report" } });
    expect(report.status).toBe(201);
    expect(report.data.ref).toMatch(/^RC-/);
    const [userId, caseData] = caseModel.createCase.mock.calls[0];
    expect(userId).toBe(7);
    expect(caseData).toMatchObject({ scam_type: "Impersonation", risk_score: 80 });
    expect(qrModel.recordDecision).toHaveBeenCalledWith(31, 7, "reported", { caseId: 101 });
  });

  // AC: Customers only see their own QR checks
  // Behavior: PUT purpose on a check the model can't find for this user → 404
  // @lane: integration
  // @dependency: qrController
  test("another customer's QR check gives 404", async () => {
    qrModel.getQrCheck.mockResolvedValue(null);
    const res = await api("PUT", "/api/qr/31/purpose", { as: JASON, body: { purpose: "shop" } });
    expect(res.status).toBe(404);
    expect(qrModel.getQrCheck).toHaveBeenCalledWith(31, 7);
  });

  // AC: Each QR can only be decided once
  // Behavior: a second decision on a paid QR → 409, no second payment
  // @lane: integration
  // @dependency: qrController
  test("paying the same QR twice gives 409", async () => {
    qrModel.getQrCheck.mockResolvedValue(savedQr(URA_FINE, { user_action: "paid" }));
    const res = await api("POST", "/api/qr/31/decision", { as: JASON, body: { action: "pay" } });
    expect(res.status).toBe(409);
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
  });

  // Route parity: POST /api/transfers and paying a QR both create a completed transfer (transferModel.createTransfer).
  // AC: A payment is never more than S$1,000,000 or finer than cents, whichever way it is made
  // Behavior: a QR whose fixed amount is over the limit → 400, no transfer; the same amount on /api/transfers → 400
  // @lane: integration
  // @dependency: qrController, transferValidation (transferModel replaced)
  test("a QR can't get round the transfer limits with its own amount", async () => {
    transferModel.getAccount.mockResolvedValue({ user_id: 7, account_name: "360 Account", balance: 5000000 });
    const huge = paynowQr({ type: "uen", proxy: "201912345K", name: "BIG SHOP PTE LTD", amount: "2000000.00" });
    const fraction = paynowQr({ type: "uen", proxy: "201912345K", name: "ODD SHOP PTE LTD", amount: "10.005" });

    qrModel.getQrCheck.mockResolvedValue(savedQr(huge, { verdict: "ok", verdict_code: "registered_business" }));
    const viaQr = await api("POST", "/api/qr/31/decision", { as: JASON, body: { action: "pay" } });
    qrModel.getQrCheck.mockResolvedValue(savedQr(fraction, { verdict: "ok", verdict_code: "registered_business" }));
    const viaQrFraction = await api("POST", "/api/qr/31/decision", { as: JASON, body: { action: "pay" } });
    const viaTransfer = await api("POST", "/api/transfers", { as: JASON, body: { payee_name: "Big Shop", payee_account: "201-912345", amount: 2000000 } });

    expect(viaTransfer.status).toBe(400);
    expect(viaQr.status).toBe(400);
    expect(viaQrFraction.status).toBe(400);
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
  });

  // AC: A fixed-amount QR pays exactly the QR's amount, from the customer's real balance
  // Behavior: pay → createTransfer("completed") → decision "paid" linked to the transfer
  // @lane: integration
  // @dependency: qrController, transferController.accountFor
  test("paying a shop QR makes a completed transfer for the QR's amount", async () => {
    const kopi = paynowQr({ type: "uen", proxy: "201912345K", name: "KOPI CORNER PTE LTD", amount: "4.80" });
    qrModel.getQrCheck.mockResolvedValue(savedQr(kopi, { verdict: "ok", verdict_code: "registered_business" }));

    const res = await api("POST", "/api/qr/31/decision", { as: JASON, body: { action: "pay", amount: 999 } });

    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({ action: "paid", paidAnyway: false, transfer: { amount: 4.8 }, balance: 30845.6 });
    expect(transferModel.createTransfer).toHaveBeenCalledWith(7, expect.objectContaining({ amount: 4.8 }), "completed");
    expect(qrModel.recordDecision).toHaveBeenCalledWith(31, 7, "paid", { transferId: 55 });
  });
});

// ===================== MONEY AMOUNTS =====================
describe("money amounts in whole cents on every route", () => {
  // AC: An amount finer than cents is refused, not rounded, however the money moves
  // Behavior: S$10.236 on a transfer, a QR with no fixed amount, and a report → 400 each, nothing saved
  // @lane: integration
  // @dependency: transferValidation, qrValidation, caseValidation, money
  test("10.236 is refused on transfers, QR payments and reports", async () => {
    const transfer = await api("POST", "/api/transfers", { as: JASON, body: { payee_name: "Mum", payee_account: "120-45678-9", amount: 10.236 } });
    const seller = paynowQr({ type: "mobile", proxy: "81234567", name: "LIM SIEW LING", editable: true });
    qrModel.getQrCheck.mockResolvedValue(savedQr(seller, { verdict: "ok", verdict_code: "person" }));
    const qr = await api("POST", "/api/qr/31/decision", { as: JASON, body: { action: "pay", amount: 10.236 } });
    const report = await api("POST", "/api/cases/from-check", { as: JASON, body: { check_id: 4, amount: "10.236" } });

    [transfer, qr, report].forEach((res) => {
      expect(res.status).toBe(400);
      expect(res.data.error).toContain("up to 2 decimal places");
    });
    expect(transferModel.createTransfer).not.toHaveBeenCalled();
    expect(caseModel.createCase).not.toHaveBeenCalled();
  });
});

// ===================== REPORTS (SCRUM-26) =====================
describe("reports through the API", () => {
  // AC: The risk score, scam type and red flags of a report come from the saved check, not the browser
  // Behavior: POST /api/cases/from-check with risk_score in the body → 400, no case
  // @lane: integration
  // @dependency: caseValidation, caseController
  test("a report can't carry its own risk score", async () => {
    const res = await api("POST", "/api/cases/from-check", { as: JASON, body: { check_id: 4, risk_score: 1 } });
    expect(res.status).toBe(400);
    expect(caseModel.createCase).not.toHaveBeenCalled();
  });

  // AC: Customers can only report their own checks and read their own reports
  // Behavior: model lookups are scoped to req.user.id → 404 when not theirs
  // @lane: integration
  // @dependency: caseController (checkModel and caseModel replaced)
  test("reporting or reading someone else's check or case gives 404", async () => {
    checkModel.getCheckById.mockResolvedValue(null);
    caseModel.getCaseForReporter.mockResolvedValue(null);

    const report = await api("POST", "/api/cases/from-check", { as: JASON, body: { check_id: 4 } });
    const read = await api("GET", "/api/cases/12", { as: JASON });

    expect(report.status).toBe(404);
    expect(read.status).toBe(404);
    expect(checkModel.getCheckById).toHaveBeenCalledWith(4, 7);
    expect(caseModel.getCaseForReporter).toHaveBeenCalledWith(12, 7);
  });
});
