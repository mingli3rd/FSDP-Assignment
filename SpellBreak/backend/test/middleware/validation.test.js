// Unit tests for every Joi validation middleware (real Joi, no mocks).
// These are the only thing between the browser and the database, so each one is checked for
// what it lets through, what it rejects with 400, and what it cleans up on req.body / req.params.
const { validateRegister, validateLogin } = require("../../middlewares/authValidation");
const { validateTransfer, validateDecision, validateTransferId } = require("../../middlewares/transferValidation");
const { validateSettings } = require("../../middlewares/settingsValidation");
const { validateQr, validatePurpose, validateQrDecision, validateQrId } = require("../../middlewares/qrValidation");
const { validateCaseFromCheck, validateCaseAction, validateCaseId, validateCreateCase } = require("../../middlewares/caseValidation");
const { validateCheck, validateMediaCheck } = require("../../middlewares/checkValidation");

// Runs one middleware and reports what happened
function run(middleware, { body = {}, params = {}, file } = {}) {
  const req = { body, params, file };
  const out = { req, status: null, error: null, next: false };
  const res = {
    status: jest.fn((code) => {
      out.status = code;
      return res;
    }),
    json: jest.fn((data) => {
      out.error = data.error;
      return res;
    }),
  };
  middleware(req, res, () => {
    out.next = true;
  });
  return out;
}

describe("authValidation", () => {
  const good = { name: "Jason Tan", email: "jason.tan@spellbreak.test", password: "Demo@1234" };

  it("accepts a valid registration", () => {
    expect(run(validateRegister, { body: good }).next).toBe(true);
  });

  it("accepts an email on a made-up domain (tlds allow: false)", () => {
    expect(run(validateRegister, { body: { ...good, email: "someone@bank.internal" } }).next).toBe(true);
  });

  it("rejects a short password, bad email and short name together", () => {
    const out = run(validateRegister, { body: { name: "J", email: "not-an-email", password: "short" } });
    expect(out.status).toBe(400);
    expect(out.error).toContain("Name must be at least 2 characters");
    expect(out.error).toContain("Email must be a valid email address");
    expect(out.error).toContain("Password must be at least 8 characters");
    expect(out.next).toBe(false);
  });

  it("rejects a registration with missing fields", () => {
    const out = run(validateRegister, { body: {} });
    expect(out.status).toBe(400);
    expect(out.error).toContain("Name is required");
    expect(out.error).toContain("Email is required");
    expect(out.error).toContain("Password is required");
  });

  it("rejects a registration that tries to set its own role", () => {
    const out = run(validateRegister, { body: { ...good, role: "employee" } });
    expect(out.status).toBe(400);
  });

  it("accepts a login with any non-empty password", () => {
    expect(run(validateLogin, { body: { email: good.email, password: "x" } }).next).toBe(true);
  });

  it("rejects a login with an empty password", () => {
    const out = run(validateLogin, { body: { email: good.email, password: "" } });
    expect(out.status).toBe(400);
    expect(out.error).toContain("Password cannot be empty");
  });
});

describe("transferValidation", () => {
  const good = { payee_name: "  Mum & Dad ", payee_account: "120-98765-4", amount: 500 };

  it("accepts a transfer and trims the payee name", () => {
    const out = run(validateTransfer, { body: { ...good } });
    expect(out.next).toBe(true);
    expect(out.req.body.payee_name).toBe("Mum & Dad");
  });

  it("turns an amount sent as text into a number", () => {
    const out = run(validateTransfer, { body: { ...good, amount: "20.50" } });
    expect(out.next).toBe(true);
    expect(out.req.body.amount).toBe(20.5);
  });

  it("rejects zero, negative and over-limit amounts", () => {
    expect(run(validateTransfer, { body: { ...good, amount: 0 } }).error).toContain("Amount must be more than S$0");
    expect(run(validateTransfer, { body: { ...good, amount: -5 } }).status).toBe(400);
    expect(run(validateTransfer, { body: { ...good, amount: 1000000.01 } }).error).toContain("max S$1,000,000");
  });

  it("refuses an amount finer than cents instead of rounding it", () => {
    const out = run(validateTransfer, { body: { ...good, amount: 10.236 } });
    expect(out.status).toBe(400);
    expect(out.error).toContain("up to 2 decimal places");
    expect(run(validateTransfer, { body: { ...good, amount: "10.236" } }).status).toBe(400);
    expect(run(validateTransfer, { body: { ...good, amount: 10.2 } }).next).toBe(true);
  });

  it("rejects an account number with letters", () => {
    const out = run(validateTransfer, { body: { ...good, payee_account: "ABC-123" } });
    expect(out.status).toBe(400);
    expect(out.error).toContain("can only have numbers, spaces and dashes");
  });

  it("rejects an empty payee name", () => {
    expect(run(validateTransfer, { body: { ...good, payee_name: "   " } }).error).toContain("Payee name is required");
  });

  it("accepts each Smart Pause decision", () => {
    ["proceeded", "cancelled", "verified"].forEach((action) => {
      expect(run(validateDecision, { body: { action } }).next).toBe(true);
    });
  });

  it("only allows case_id and check_id when the decision is 'reported'", () => {
    expect(run(validateDecision, { body: { action: "reported", case_id: 4, check_id: 9 } }).next).toBe(true);
    expect(run(validateDecision, { body: { action: "proceeded", case_id: 4 } }).status).toBe(400);
  });

  it("rejects an unknown decision", () => {
    expect(run(validateDecision, { body: { action: "deleted" } }).error).toContain("action must be");
  });

  it("turns the transfer id into a number, and rejects a bad one", () => {
    const out = run(validateTransferId, { params: { id: "42" } });
    expect(out.next).toBe(true);
    expect(out.req.params.id).toBe(42);
    expect(run(validateTransferId, { params: { id: "0" } }).status).toBe(400);
    expect(run(validateTransferId, { params: { id: "abc" } }).error).toBe("Transfer id must be a positive number");
  });
});

describe("settingsValidation", () => {
  it("accepts a partial change", () => {
    expect(run(validateSettings, { body: { extension_on: true } }).next).toBe(true);
    expect(run(validateSettings, { body: { features: { qr: false } } }).next).toBe(true);
  });

  it("rejects an empty change", () => {
    expect(run(validateSettings, { body: {} }).error).toBe("Send at least one setting to change");
  });

  it("only allows 1, 2 or 3 signals before pausing", () => {
    expect(run(validateSettings, { body: { pause_threshold: 3 } }).next).toBe(true);
    expect(run(validateSettings, { body: { pause_threshold: 0 } }).error).toContain("1, 2 or 3");
    expect(run(validateSettings, { body: { pause_threshold: 4 } }).error).toContain("1, 2 or 3");
    expect(run(validateSettings, { body: { pause_threshold: 1.5 } }).status).toBe(400);
  });

  it("rejects a feature that doesn't exist", () => {
    expect(run(validateSettings, { body: { features: { unlock_everything: true } } }).status).toBe(400);
  });
});

describe("qrValidation", () => {
  it("accepts a QR payload and trims it", () => {
    const out = run(validateQr, { body: { payload: "  000201...  " } });
    expect(out.next).toBe(true);
    expect(out.req.body.payload).toBe("000201...");
  });

  it("rejects an empty or very long payload", () => {
    expect(run(validateQr, { body: { payload: "" } }).error).toBe("Scan a QR code first");
    expect(run(validateQr, { body: {} }).error).toBe("Scan a QR code first");
    expect(run(validateQr, { body: { payload: "x".repeat(1001) } }).error).toContain("too much in it");
  });

  it("only accepts the four purposes", () => {
    ["gov", "charity", "shop", "person"].forEach((purpose) => expect(run(validatePurpose, { body: { purpose } }).next).toBe(true));
    expect(run(validatePurpose, { body: { purpose: "crypto" } }).error).toBe("Choose what you're paying for");
  });

  it("accepts pay with an amount, and cancel or report without one", () => {
    expect(run(validateQrDecision, { body: { action: "pay", amount: 25 } }).next).toBe(true);
    expect(run(validateQrDecision, { body: { action: "cancel" } }).next).toBe(true);
    expect(run(validateQrDecision, { body: { action: "report" } }).next).toBe(true);
  });

  it("rejects a zero, over-limit or finer-than-cents amount", () => {
    expect(run(validateQrDecision, { body: { action: "pay", amount: 0 } }).error).toContain("more than S$0");
    expect(run(validateQrDecision, { body: { action: "pay", amount: 1000001 } }).error).toContain("max S$1,000,000");
    expect(run(validateQrDecision, { body: { action: "pay", amount: 1.234 } }).error).toContain("up to 2 decimal places");
  });

  it("rejects an unknown action", () => {
    expect(run(validateQrDecision, { body: { action: "refund" } }).error).toContain("action must be pay, cancel or report");
  });

  it("turns the QR check id into a number, and rejects a bad one", () => {
    const out = run(validateQrId, { params: { id: "7" } });
    expect(out.req.params.id).toBe(7);
    expect(run(validateQrId, { params: { id: "-1" } }).error).toBe("QR check id must be a positive number");
  });
});

describe("caseValidation", () => {
  it("fills in the defaults for a report from a check", () => {
    const out = run(validateCaseFromCheck, { body: { check_id: 12 } });
    expect(out.next).toBe(true);
    expect(out.req.body).toEqual({
      check_id: 12,
      include: ["result", "message", "links", "deepfake", "note"],
      note: "",
      amount: null,
      from: "website",
    });
  });

  it("rejects a report without a check, or with an unknown part to include", () => {
    expect(run(validateCaseFromCheck, { body: {} }).error).toContain("Choose the check to report");
    expect(run(validateCaseFromCheck, { body: { check_id: 1, include: ["passwords"] } }).status).toBe(400);
    expect(run(validateCaseFromCheck, { body: { check_id: 1, include: ["note", "note"] } }).status).toBe(400);
  });

  it("refuses a money-at-stake amount finer than cents", () => {
    expect(run(validateCaseFromCheck, { body: { check_id: 1, amount: 99.999 } }).error).toContain("up to 2 decimal places");
    expect(run(validateCaseFromCheck, { body: { check_id: 1, amount: 99.99 } }).next).toBe(true);
  });

  it("rejects a negative amount and a note over 1000 characters", () => {
    expect(run(validateCaseFromCheck, { body: { check_id: 1, amount: -1 } }).error).toContain("Amount cannot be negative");
    expect(run(validateCaseFromCheck, { body: { check_id: 1, note: "x".repeat(1001) } }).error).toContain("too long");
  });

  it("does not let the browser send its own risk score with a report", () => {
    expect(run(validateCaseFromCheck, { body: { check_id: 1, risk_score: 5 } }).status).toBe(400);
  });

  it("accepts each staff action and rejects an unknown one", () => {
    ["contact", "escalate", "mark_scam", "release", "note"].forEach((action) =>
      expect(run(validateCaseAction, { body: { action } }).next).toBe(true)
    );
    expect(run(validateCaseAction, { body: { action: "delete" } }).error).toContain("Action must be");
  });

  it("checks the case id", () => {
    expect(run(validateCaseId, { params: { id: "5" } }).next).toBe(true);
    expect(run(validateCaseId, { params: { id: "1.5" } }).error).toBe("Case id must be a positive whole number");
  });

  it("still validates the old one-tap report shape (kept for reference, not routed)", () => {
    const out = run(validateCreateCase, {
      body: { scam_type: "Impersonation", looks_like: "Fake bank call", risk_score: 80, source: "Website", evidence: "Call log" },
    });
    expect(out.next).toBe(true);
    expect(out.req.body.signals).toEqual([]);
    expect(run(validateCreateCase, { body: { risk_score: 101 } }).status).toBe(400);
  });
});

describe("checkValidation", () => {
  it("accepts a text check", () => {
    expect(run(validateCheck, { body: { mode: "text", text: "Your parcel is held, pay S$2 at this link" } }).next).toBe(true);
  });

  it("rejects a text check that is too short or missing", () => {
    expect(run(validateCheck, { body: { mode: "text", text: "hi" } }).error).toContain("at least 3 characters");
    expect(run(validateCheck, { body: { mode: "text" } }).error).toContain("Paste the message or link to check.");
  });

  it("rejects an unknown mode", () => {
    expect(run(validateCheck, { body: { mode: "video", text: "hello there" } }).error).toContain("mode must be 'text' or 'image'");
  });

  it("needs a file for an image check", () => {
    expect(run(validateCheck, { body: { mode: "image" } }).error).toBe("Choose a screenshot or QR code to check.");
    expect(run(validateCheck, { body: { mode: "image" }, file: { buffer: Buffer.from("x") } }).next).toBe(true);
  });

  it("accepts the optional payment fields, including blanks from an empty form", () => {
    const body = { mode: "text", text: "Pay me now", payee_name: "", payee_account: "+65 9123-4567", amount: "" };
    expect(run(validateCheck, { body }).next).toBe(true);
  });

  it("refuses a payment amount finer than cents on a check", () => {
    const body = { mode: "text", text: "Pay me now", amount: "4800.555" };
    expect(run(validateCheck, { body }).error).toContain("up to 2 decimal places");
  });

  it("rejects a payee account with letters", () => {
    const body = { mode: "text", text: "Pay me now", payee_account: "DBS 123" };
    expect(run(validateCheck, { body }).error).toContain("can only have numbers");
  });

  it("needs a file for a video or voice check", () => {
    expect(run(validateMediaCheck, { body: {} }).error).toBe("Choose a video or voice note to check.");
    expect(run(validateMediaCheck, { body: { note: "Boss on WhatsApp" }, file: { buffer: Buffer.from("x") } }).next).toBe(true);
    expect(run(validateMediaCheck, { body: { note: "x".repeat(1001) }, file: {} }).error).toContain("under 1000 characters");
  });
});
