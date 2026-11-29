// SCRUM-26: building a case from the customer's saved check, and showing it back to them.
const { buildCaseFromCheck, customerStatus, customerTimeline } = require("../../services/caseReport");

const CHECK = {
  id: 41,
  media_type: "text",
  source: "WhatsApp",
  text: "Ma it's me, I lost my phone. Send S$3,000 to my friend's account now. Don't tell Dad.",
  created_at: "2026-11-29T14:05:00Z",
  deepfake: null,
  result: {
    level: "likely_scam",
    claimed_identity: "your son",
    requested_action: "transfer S$3,000 to a friend's account",
    tricks: [{ name: "Urgency", quote: "now" }, { name: "Secrecy", quote: "Don't tell Dad" }],
    extracted: { links: [], phone_numbers: ["+65 8123 4567"], bank_accounts: [] },
    scam_type: "voice_clone_family",
    ai_indicators: { ai_generated_signs: [] },
    risk: { score: 92, reasons: ["Someone you know asked for money.", "The AI check found clear scam patterns (2 tricks)."] },
  },
};

describe("buildCaseFromCheck", () => {
  test("the score, type and red flags come from the check, not the browser", () => {
    const c = buildCaseFromCheck(CHECK, { scamName: "Cloned voice of a family member" });
    expect(c.check_id).toBe(41);
    expect(c.risk_score).toBe(92);
    expect(c.scam_type).toBe("Impersonation");
    expect(c.looks_like).toBe("Cloned voice of a family member");
    expect(c.signals).toEqual(["Urgency", "Secrecy"]);
    expect(c.source).toBe("Quick Scam Check");
  });

  test("only the evidence the customer chose is included", () => {
    const c = buildCaseFromCheck(CHECK, { include: ["result"] });
    expect(c.evidence).toContain("SpellBreak result: Likely scam (risk 92/100)");
    expect(c.evidence).toContain("Red flag: Secrecy – “Don't tell Dad”");
    expect(c.evidence.includes("What they sent")).toBe(false);
    expect(c.evidence.includes("+65 8123 4567")).toBe(false);
  });

  test("the result is always included, even if not chosen", () => {
    const c = buildCaseFromCheck(CHECK, { include: ["message"] });
    expect(c.evidence).toContain("SpellBreak result");
    expect(c.evidence).toContain("What they sent (card numbers, NRICs and codes hidden)");
  });

  test("the note and the amount at stake are added", () => {
    const c = buildCaseFromCheck(CHECK, { note: "He called from an unknown number", amount: 3000, from: "smart_pause" });
    expect(c.evidence).toContain("Customer’s note: He called from an unknown number");
    expect(c.amount).toBe(3000);
    expect(c.amount_note).toBe("S$3,000 at stake");
    expect(c.source).toBe("Mobile app, Smart Pause");
  });

  test("the summary can be used for a police report", () => {
    const c = buildCaseFromCheck(CHECK, { scamName: "Cloned voice of a family member", amount: 3000 });
    expect(c.summary).toContain("Scam report from a SpellBreak check");
    expect(c.summary).toContain("a message from WhatsApp");
    expect(c.summary).toContain("Result: Likely scam, risk 92/100. Looks like: Cloned voice of a family member");
    expect(c.summary).toContain("Claimed to be: your son");
    expect(c.summary).toContain("Amount at stake: S$3,000");
  });

  test("a video call with a deepfake scan adds it as evidence and a red flag", () => {
    const c = buildCaseFromCheck({ ...CHECK, media_type: "video", deepfake: { videoLevel: "high", videoScore: 0.91 } });
    expect(c.evidence).toContain("Deepfake scan: face and picture show strong AI signs");
    expect(c.evidence).toContain("What was said");
    expect(c.signals).toContain("Deepfake video");
  });

  test("a check with no score uses its level, and an unknown type is Other", () => {
    const c = buildCaseFromCheck({ ...CHECK, result: { ...CHECK.result, risk: undefined, scam_type: "other", level: "some_signs" } });
    expect(c.risk_score).toBe(55);
    expect(c.scam_type).toBe("Other");
  });
});

describe("customer view", () => {
  test("status in plain words", () => {
    expect(customerStatus("new", null)).toBe("Sent to OCBC, waiting for review");
    expect(customerStatus("closed", "scam")).toBe("Closed: OCBC confirmed it was a scam");
    expect(customerStatus("closed", "released")).toBe("Closed: OCBC found it was not a scam");
  });

  test("timeline: pause, check, choice, report, staff steps (no internal notes)", () => {
    const t = customerTimeline(
      { paused_at: "2026-11-29T14:02:00Z", transfer_amount: 20000, payee_name: "Lee Wei Ming", check_at: "2026-11-29T14:03:00Z", media_type: "video", risk_level: "high", user_action: "reported", resolved_at: "2026-11-29T14:04:00Z" },
      [
        { event_type: "created", details: '{"action":"report"}', created_at: "2026-11-29T14:04:30Z" },
        { event_type: "note", details: '{"action":"note","note":"internal: called bank"}', created_at: "2026-11-29T15:00:00Z" },
        { event_type: "status_change", details: '{"action":"mark_scam"}', created_at: "2026-11-29T16:00:00Z" },
      ]
    );
    expect(t.map((x) => x.text)).toEqual([
      "Smart Pause paused your S$20,000 transfer to Lee Wei Ming",
      "You checked a video call with SpellBreak: Likely scam",
      "You cancelled the transfer and reported it",
      "Report sent to the OCBC triage team",
      "OCBC confirmed it was a scam",
    ]);
  });
});
