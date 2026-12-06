const express = require("express");
const sql = require("mssql");
const dotenv = require("dotenv");
const path = require("path");
const cookieParser = require("cookie-parser");

dotenv.config();
const dbConfig = require("./dbConfig");

// --- Auth (register / login / logout, shared by customers + employees) ---
const authController = require("./controllers/authController");
const { validateRegister, validateLogin } = require("./middlewares/authValidation");
const { verifyToken, requireEmployee, requireCustomer } = require("./middlewares/authMiddleware");

// --- Spellbreak AI check (SCRUM-17) ---
const checkController = require("./controllers/checkController");
const { validateCheck } = require("./middlewares/checkValidation");
const { uploadCheckImage } = require("./middlewares/uploadImage");

// --- Deepfake video / voice check (SCRUM-35, SCRUM-55) ---
const { validateMediaCheck } = require("./middlewares/checkValidation");
const { uploadCheckMedia } = require("./middlewares/uploadMedia");

// --- Cases (one-tap report + Employee Triage Dashboard: SCRUM-25, 26, 27) ---
const caseController = require("./controllers/caseController");

// SCRUM-28: known AI-scam library
const scamTypeController = require("./controllers/scamTypeController");

// SCRUM-19: Smart Pause on transfers
const transferController = require("./controllers/transferController");
const { validateTransfer, validateDecision, validateTransferId } = require("./middlewares/transferValidation");
const settingsController = require("./controllers/settingsController");

// SCRUM-49: QR payment check
const qrController = require("./controllers/qrController");
const { validateQr, validatePurpose, validateQrDecision, validateQrId } = require("./middlewares/qrValidation");
const { validateSettings } = require("./middlewares/settingsValidation");
const { validateCaseFromCheck, validateCaseAction, validateCaseId } = require("./middlewares/caseValidation");

const app = express();
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "..", "frontend")));

// ===================== HEALTH CHECK =====================
app.get("/api/health", async (req, res) => {
  try {
    const connection = await sql.connect(dbConfig);
    const result = await connection.request().query("SELECT COUNT(*) AS scenarios FROM Scenarios");
    res.status(200).json({ status: "ok", scenarios: result.recordset[0].scenarios });
  } catch (error) {
    console.error("Health check error:", error);
    res.status(500).json({ status: "error", message: error.message });
  }
});

// ===================== AUTH ROUTES =====================
app.post("/api/auth/register", validateRegister, authController.register);
app.post("/api/auth/login", validateLogin, authController.login);
app.post("/api/auth/logout", authController.logout);
app.get("/api/auth/me", verifyToken, authController.getCurrentUser);

// ===================== SPELLBREAK AI CHECK (SCRUM-17) =====================
// Logged-in customers only. uploadCheckImage runs first to read the multipart form
// (text fields + optional image), then validation, then the AI check.
app.post("/api/checks", verifyToken, requireCustomer, uploadCheckImage, validateCheck, checkController.createCheck);
// SCRUM-35: video call or voice note -> frames + transcript -> deepfake scan + AI check
app.post("/api/checks/media", verifyToken, requireCustomer, uploadCheckMedia, validateMediaCheck, checkController.createMediaCheck);
app.get("/api/checks/mine", verifyToken, requireCustomer, checkController.getMyChecks);
app.get("/api/checks/:id", verifyToken, requireCustomer, checkController.getCheck);

// SCRUM-28: the known AI-scam library that every check is matched against
app.get("/api/scam-types", scamTypeController.getScamTypes);

// ===================== SMART PAUSE (SCRUM-19) =====================
// Simulated bank account and transfers. The server checks each transfer against the
// account's own history and pauses it only when the warning signs stack up.
app.get("/api/account", verifyToken, requireCustomer, transferController.getAccount);
app.post("/api/transfers/check", verifyToken, requireCustomer, validateTransfer, transferController.checkTransfer);
app.post("/api/transfers", verifyToken, requireCustomer, validateTransfer, transferController.createTransfer);
app.post("/api/transfers/:id/decision", verifyToken, requireCustomer, validateTransferId, validateDecision, transferController.decideTransfer);
// The customer's extension settings (on/off, features, how many signals before Smart Pause steps in)
app.get("/api/settings", verifyToken, requireCustomer, settingsController.getSettings);
app.put("/api/settings", verifyToken, requireCustomer, validateSettings, settingsController.updateSettings);

// ===================== QR PAYMENT CHECK (SCRUM-49) =====================
// The phone sends what the QR says; the server works out who it really pays and decides.
// Paying makes a real payment; reporting sends a real case to the triage dashboard.
app.post("/api/qr/check", verifyToken, requireCustomer, validateQr, qrController.checkQr);
app.put("/api/qr/:id/purpose", verifyToken, requireCustomer, validateQrId, validatePurpose, qrController.setPurpose);
app.post("/api/qr/:id/decision", verifyToken, requireCustomer, validateQrId, validateQrDecision, qrController.decideQr);

// ===================== CASE ROUTES (customer) =====================
// SCRUM-26: report a check the customer ran. The server builds the case from the saved check, so the
// risk score, scam type and red flags can't be sent from the browser. (The older POST /api/cases, which
// took those from the browser, is no longer routed.) Then the customer follows their reports.
app.post("/api/cases/from-check", verifyToken, requireCustomer, validateCaseFromCheck, caseController.createCaseFromCheck);
app.get("/api/cases/mine", verifyToken, requireCustomer, caseController.listMyCases);
app.get("/api/cases/:id", verifyToken, requireCustomer, validateCaseId, caseController.getMyCase);

// ===================== EMPLOYEE TRIAGE ROUTES (SCRUM-25, SCRUM-27) =====================
app.get("/api/employee/cases", verifyToken, requireEmployee, caseController.listCases);
app.get("/api/employee/cases/:id", verifyToken, requireEmployee, validateCaseId, caseController.getCase);
app.post("/api/employee/cases/:id/actions", verifyToken, requireEmployee, validateCaseId, validateCaseAction, caseController.applyAction);

// Mobile banking demo (extension screens) on port 4000 - see mobile-server.js
require("./mobile-server");

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
  console.log(`→ http://localhost:${port}`);
});

process.on("SIGINT", async () => {
  console.log("Server is gracefully shutting down");
  await sql.close();
  console.log("Database connections closed");
  process.exit(0);
});
