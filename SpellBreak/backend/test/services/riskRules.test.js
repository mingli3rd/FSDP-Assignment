// SCRUM-56: unit tests for the AI-scam rules and the final score. All examples are synthetic.
const rules = require("../../services/riskRules");

// A combined AI result with nothing found. Each test changes only what it needs.
function aiResult(overrides = {}) {
  return {
    level: "no_common_signs",
    confidence: 0.8,
    claimed_identity: "",
    requested_action: "",
    tricks: [],
    extracted: { links: [], phone_numbers: [], bank_accounts: [] },
    scam_type: "none",
    ai_indicators: { public_figure_endorsement: false, claims_known_person: false, personal_details_used: false, ai_generated_signs: [] },
    safe_actions: ["Check again if they later ask for money or codes"],
    ...overrides,
  };
}

describe("Rule 1: public figure + investment or money", () => {
  test("a minister promoting guaranteed returns is flagged as a common deepfake format", () => {
    const text = "As seen on the news, the Minister says invest S$500 today for guaranteed 30% returns.";
    const result = rules.applyRules(aiResult(), { text });
    expect(result.risk.rules).toContain("public_figure");
    expect(result.level).not.toBe("no_common_signs");
    expect(result.scam_type).toBe("deepfake_investment");
    expect(result.risk.reasons.join(" ")).toMatch(/common deepfake format/);
  });

  test("the AI's public-figure flag also counts", () => {
    const ai = aiResult({
      level: "some_signs",
      ai_indicators: { ...aiResult().ai_indicators, public_figure_endorsement: true },
      requested_action: "invest in an AI trading bot",
    });
    expect(rules.publicFigureRule(ai, "")).not.toBeNull();
  });

  test("a public figure without any investment or money request is not flagged", () => {
    expect(rules.publicFigureRule(aiResult(), "The Prime Minister gave a speech about the economy today.")).toBeNull();
  });
});

describe("Rule 2: known person + money", () => {
  test("a 'family member' asking for money is never below 'Some scam signs'", () => {
    const text = "Ma it is me, I lost my phone. Transfer $3,000 now, don't tell Dad.";
    const result = rules.applyRules(aiResult(), { text });
    expect(result.risk.rules).toContain("known_person");
    expect(result.level).not.toBe("no_common_signs");
  });

  test("the first safe action is always to call them back on a saved number", () => {
    const ai = aiResult({
      level: "likely_scam",
      claimed_identity: "your boss David",
      requested_action: "pay a vendor S$4,800 before 5pm",
      safe_actions: ["Do not transfer any money", "Call David on the number saved in your phone"],
    });
    const result = rules.applyRules(ai, { text: "It's David. Pay the vendor before 5pm and keep it between us." });
    expect(result.safe_actions[0]).toBe(rules.CALL_BACK);
    expect(result.safe_actions.filter((a) => /saved/i.test(a))).toHaveLength(1); // no duplicate call-back advice
  });

  test("a normal family message with no money request is left alone", () => {
    const text = "Hi Dad, can you pick me up at 6? I'll pay for dinner.";
    const result = rules.applyRules(aiResult(), { text });
    expect(result.risk.rules).not.toContain("known_person");
    expect(result.level).toBe("no_common_signs");
  });
});

describe("Rule 3: payee match", () => {
  const payment = { payee_name: "Apex Trading Pte Ltd", payee_account: "551-229-1001", amount: 4800 };

  test("an account in the content that matches the payee is the strongest signal", () => {
    const ai = aiResult({ extracted: { links: [], phone_numbers: [], bank_accounts: ["551-229-1001"] } });
    const result = rules.applyRules(ai, { text: "Please pay to UOB 551-229-1001 today.", payment });
    expect(result.risk.rules).toContain("payee_match");
    expect(result.risk.score).toBeGreaterThanOrEqual(rules.PAYEE_MATCH_SCORE);
    expect(result.level).toBe("likely_scam");
    expect(result.risk.reasons).toContain("The account in this message is the one you're paying now.");
  });

  test("matches even when the account is written differently", () => {
    const ai = aiResult();
    expect(rules.payeeMatchRule(ai, "Account 5512291001, pay now", payment)).not.toBeNull();
  });

  test("the payee's name in the content also matches", () => {
    const rule = rules.payeeMatchRule(aiResult(), "Send it to Apex Trading Pte Ltd, they are our new supplier.", payment);
    expect(rule).not.toBeNull();
    expect(rule.reason).toMatch(/Apex Trading Pte Ltd/);
  });

  test("a different account does not match", () => {
    const ai = aiResult({ extracted: { links: [], phone_numbers: [], bank_accounts: ["123-456-7890"] } });
    expect(rules.payeeMatchRule(ai, "Pay 123-456-7890", payment)).toBeNull();
  });

  test("no payment details means no payee check", () => {
    expect(rules.payeeMatchRule(aiResult(), "Pay 551-229-1001", null)).toBeNull();
  });
});

describe("Rule 4: scoring = max(transaction risk, content and deepfake score)", () => {
  test("the AI's level is never lowered by the rules", () => {
    const result = rules.applyRules(aiResult({ level: "likely_scam" }), { text: "" });
    expect(result.level).toBe("likely_scam");
    expect(result.risk.score).toBeGreaterThanOrEqual(rules.LIKELY_SCAM);
  });

  test("a risky payment raises the result even when the content looks clean", () => {
    const result = rules.applyRules(aiResult(), { text: "Hello", payment: { transaction_risk: 70 } });
    expect(result.risk.content_score).toBe(rules.AI_BASE.no_common_signs);
    expect(result.risk.score).toBe(70);
    expect(result.level).toBe("some_signs");
  });

  test("clean content never lowers a high transaction risk", () => {
    const result = rules.applyRules(aiResult(), { text: "", payment: { transaction_risk: 90 } });
    expect(result.risk.score).toBe(90);
    expect(result.level).toBe("likely_scam");
  });

  test("a strong deepfake scan makes it 'Likely scam' even if the AI found nothing", () => {
    const result = rules.applyRules(aiResult(), { text: "", deepfakeScore: 0.85 });
    expect(result.level).toBe("likely_scam");
    expect(result.risk.rules).toContain("deepfake");
  });

  test("a weak deepfake score adds a little but does not decide on its own", () => {
    const result = rules.applyRules(aiResult(), { text: "", deepfakeScore: 0.5 });
    expect(result.risk.score).toBe(rules.AI_BASE.no_common_signs + rules.POINTS.deepfakeSome);
  });

  test("the score stays between 0 and 100", () => {
    const ai = aiResult({
      level: "likely_scam",
      claimed_identity: "Minister",
      requested_action: "invest S$10,000",
      ai_indicators: { public_figure_endorsement: true, claims_known_person: true, personal_details_used: true, ai_generated_signs: [] },
    });
    const result = rules.applyRules(ai, { text: "invest S$10,000 now", deepfakeScore: 0.95, payment: { transaction_risk: 100 } });
    expect(result.risk.score).toBeLessThanOrEqual(100);
  });
});

describe("Output for the Risk Explainer", () => {
  test("always one of the three levels, never 'safe', with reasons and a scam type", () => {
    const result = rules.applyRules(aiResult(), { text: "Lunch at 12?" });
    expect(["likely_scam", "some_signs", "no_common_signs"]).toContain(result.level);
    expect(result.risk.reasons.length).toBeGreaterThan(0);
    expect(result.scam_type).toBe("none");
  });

  test("levelFromScore uses the 80 / 50 bands", () => {
    expect(rules.levelFromScore(80)).toBe("likely_scam");
    expect(rules.levelFromScore(79)).toBe("some_signs");
    expect(rules.levelFromScore(50)).toBe("some_signs");
    expect(rules.levelFromScore(49)).toBe("no_common_signs");
  });
});

// SCRUM-19: the Smart Pause reasons appear when the payment itself raised the score
describe("transaction risk from Smart Pause", () => {
  const { applyRules } = require("../../services/riskRules");
  const ai = { level: "no_common_signs", confidence: 0.8, claimed_identity: "", requested_action: "", tricks: [], extracted: { links: [], phone_numbers: [], bank_accounts: [] }, scam_type: "none", ai_indicators: { public_figure_endorsement: false, claims_known_person: false, personal_details_used: false, ai_generated_signs: [] }, safe_actions: [] };

  test("uses the Smart Pause reasons and score", () => {
    const r = applyRules(ai, { text: "Hi, please pay the invoice", payment: { payee_name: "Lee Wei Ming", payee_account: "027-912345-6", amount: 20000, transaction_risk: 80, transaction_reasons: ["You have never sent money to Lee Wei Ming before", "It is 65% of your available balance"] } });
    expect(r.risk.score).toBe(80);
    expect(r.risk.transaction_risk).toBe(80);
    expect(r.level).toBe("likely_scam");
    expect(r.risk.reasons).toContain("Smart Pause: You have never sent money to Lee Wei Ming before.");
  });
});
