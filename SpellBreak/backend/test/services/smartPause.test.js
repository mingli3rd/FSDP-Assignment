// SCRUM-19: the Smart Pause check compares a transfer with the account's own history.
const { assessTransfer, accountKey, money } = require("../../services/smartPause");

const NOW = new Date("2026-11-29T10:00:00+08:00");
const daysAgo = (d) => new Date(NOW - d * 86400000);

// Six months of everyday transfers: allowance to parents, a sister, small splits with friends
const HISTORY = [
  ...[1, 31, 62, 92, 123, 153].map((d) => ({ payee_account: "POSB 120-45678-9", amount: 500, created_at: daysAgo(d) })),
  ...[5, 40, 80, 120].map((d) => ({ payee_account: "OCBC 601-223344-001", amount: 80, created_at: daysAgo(d) })),
  ...[3, 17, 45, 70, 101].map((d) => ({ payee_account: "DBS 027-555123-4", amount: 35, created_at: daysAgo(d) })),
  { payee_account: "UOB 380-111222-3", amount: 900, created_at: daysAgo(60) },
];
const MUM = { payee_name: "Mum", payee_account: "POSB 120-45678-9" };

describe("Smart Pause: the demo case", () => {
  test("Jason, 34, sending S$20,000 to a new account is paused, with reasons", () => {
    const r = assessTransfer(
      { payee_name: "Lee Wei Ming", payee_account: "DBS 027-912345-6", amount: 20000 },
      { balance: 30850.4, history: HISTORY, payee: null, reports: 0, now: NOW }
    );
    expect(r.pause).toBe(true);
    expect(r.signals.map((s) => s.code)).toEqual(["new_payee", "unusual_amount", "large_share"]);
    expect(r.score).toBe(80);
    expect(r.reasons[0]).toBe("You have never sent money to Lee Wei Ming before");
    expect(r.reasons[1]).toContain("S$20,000 is much more than you usually send");
    expect(r.reasons[2]).toBe("It is 65% of your available balance");
  });
});

describe("Smart Pause stays quiet on normal payments", () => {
  test("the usual monthly allowance to Mum", () => {
    const r = assessTransfer({ ...MUM, amount: 500 }, { balance: 30850.4, history: HISTORY, payee: { added_at: daysAgo(400) }, now: NOW });
    expect(r.pause).toBe(false);
    expect(r.signals.length).toBe(0);
    expect(r.score).toBe(0);
  });

  test("a small payment to a new payee: one signal is not enough", () => {
    const r = assessTransfer({ payee_name: "Hawker stall", payee_account: "PAYNOW 91234567", amount: 12 }, { balance: 30850.4, history: HISTORY, now: NOW });
    expect(r.signals.map((s) => s.code)).toEqual(["new_payee"]);
    expect(r.pause).toBe(false);
  });

  test("a bigger payment to someone you pay often is not 'unusual' if it isn't above your biggest", () => {
    const r = assessTransfer({ ...MUM, amount: 900 }, { balance: 30850.4, history: HISTORY, now: NOW });
    expect(r.signals.length).toBe(0);
  });

  test("a large payment to a known payee with plenty of balance: one signal, no pause", () => {
    const r = assessTransfer({ ...MUM, amount: 5000 }, { balance: 30850.4, history: HISTORY, now: NOW });
    expect(r.signals.map((s) => s.code)).toEqual(["unusual_amount"]);
    expect(r.pause).toBe(false);
  });
});

describe("Smart Pause signals", () => {
  test("a payee added minutes ago says when", () => {
    const r = assessTransfer(
      { payee_name: "Apex Trading Pte Ltd", payee_account: "UOB 451-302-2291", amount: 4800 },
      { balance: 7950.12, history: HISTORY, payee: { added_at: new Date(NOW - 3 * 60000) }, now: NOW }
    );
    expect(r.reasons[0]).toBe("Apex Trading Pte Ltd was added as a payee 3 minutes ago");
    expect(r.reasons).toContain("It is 60% of your available balance");
    expect(r.pause).toBe(true);
  });

  test("a payee reported by other customers pauses on its own", () => {
    const r = assessTransfer({ ...MUM, amount: 500 }, { balance: 30850.4, history: HISTORY, reports: 2, now: NOW });
    expect(r.signals.map((s) => s.code)).toEqual(["reported_payee"]);
    expect(r.reasons[0]).toBe("2 other customers have reported this account to OCBC");
    expect(r.pause).toBe(true);
    expect(r.score).toBe(50);
  });

  test("account numbers match whatever the spacing", () => {
    const r = assessTransfer({ payee_name: "Mum", payee_account: "posb 120 45678 9", amount: 500 }, { balance: 30850.4, history: HISTORY, now: NOW });
    expect(r.signals.length).toBe(0);
    expect(accountKey("UOB 451-302-2291")).toBe("UOB4513022291");
  });

  test("with little history, S$1,000 or more counts as unusual", () => {
    const r = assessTransfer({ payee_name: "Someone", payee_account: "123", amount: 1500 }, { balance: 10000, history: [], now: NOW });
    expect(r.signals.map((s) => s.code)).toEqual(["new_payee", "unusual_amount"]);
    expect(r.pause).toBe(true);
  });

  test("sending everything says so", () => {
    const r = assessTransfer({ ...MUM, amount: 3000 }, { balance: 3000, history: HISTORY, now: NOW });
    expect(r.reasons).toContain("It would use all of your available balance");
  });

  test("the score never goes above 100", () => {
    const r = assessTransfer({ payee_name: "X", payee_account: "999", amount: 9000 }, { balance: 10000, history: HISTORY, reports: 3, now: NOW });
    expect(r.signals.length).toBe(4);
    expect(r.score).toBe(100);
  });

  test("money is written the Singapore way", () => {
    expect(money(20000)).toBe("S$20,000");
    expect(money(4800.5)).toBe("S$4,800.50");
  });

  test("the customer's own threshold: 1 signal pauses, 3 needs three", () => {
    const newSmall = { payee_name: "Hawker stall", payee_account: "91234567", amount: 12 };
    expect(assessTransfer(newSmall, { balance: 30850.4, history: HISTORY, pauseAt: 1, now: NOW }).pause).toBe(true);
    const two = { payee_name: "Someone", payee_account: "999", amount: 1500 };
    expect(assessTransfer(two, { balance: 30850.4, history: HISTORY, pauseAt: 3, now: NOW }).pause).toBe(false);
    expect(assessTransfer(two, { balance: 30850.4, history: HISTORY, pauseAt: 2, now: NOW }).pause).toBe(true);
  });
});
