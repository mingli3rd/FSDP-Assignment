// Unit tests for locking an email after too many wrong passwords
const loginAttempts = require("../../services/loginAttempts");

const { MAX_FAILURES, WINDOW_MS, LOCK_MS } = loginAttempts;
const EMAIL = "jason.tan@spellbreak.test";
const T0 = 1_800_000_000_000;

describe("loginAttempts", () => {
  beforeEach(() => loginAttempts.reset());

  it("doesn't lock before the 5th wrong password", () => {
    for (let i = 1; i < MAX_FAILURES; i += 1) expect(loginAttempts.recordFailure(EMAIL, T0 + i)).toBe(0);
    expect(loginAttempts.lockedFor(EMAIL, T0 + 10)).toBe(0);
  });

  it("locks for 15 minutes on the 5th wrong password", () => {
    for (let i = 1; i < MAX_FAILURES; i += 1) loginAttempts.recordFailure(EMAIL, T0);
    expect(loginAttempts.recordFailure(EMAIL, T0)).toBe(LOCK_MS);
    expect(loginAttempts.lockedFor(EMAIL, T0 + 60000)).toBe(LOCK_MS - 60000);
    expect(loginAttempts.lockedFor(EMAIL, T0 + LOCK_MS)).toBe(0);
  });

  it("treats the email the same in any letter case and with spaces", () => {
    for (let i = 0; i < MAX_FAILURES; i += 1) loginAttempts.recordFailure(i % 2 ? " JASON.TAN@SpellBreak.test " : EMAIL, T0);
    expect(loginAttempts.lockedFor(EMAIL, T0)).toBeGreaterThan(0);
  });

  it("forgets wrong passwords older than 15 minutes", () => {
    for (let i = 1; i < MAX_FAILURES; i += 1) loginAttempts.recordFailure(EMAIL, T0);
    expect(loginAttempts.recordFailure(EMAIL, T0 + WINDOW_MS + 1)).toBe(0);
  });

  it("starts again from zero after a successful login", () => {
    for (let i = 1; i < MAX_FAILURES; i += 1) loginAttempts.recordFailure(EMAIL, T0);
    loginAttempts.recordSuccess(EMAIL);
    expect(loginAttempts.recordFailure(EMAIL, T0)).toBe(0);
  });

  it("only locks the email that was guessed", () => {
    for (let i = 0; i < MAX_FAILURES; i += 1) loginAttempts.recordFailure(EMAIL, T0);
    expect(loginAttempts.lockedFor("alex.lim@spellbreak.test", T0)).toBe(0);
  });
});
