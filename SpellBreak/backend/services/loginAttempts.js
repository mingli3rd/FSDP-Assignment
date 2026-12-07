// Locks an email for a while after too many wrong passwords, so nobody can keep guessing.
// Kept in memory: it resets when the server restarts, which is fine for this prototype
// (a real bank would keep it in the database or a cache shared by all servers).
const MAX_FAILURES = 5; // wrong passwords allowed...
const WINDOW_MS = 15 * 60 * 1000; // ...within 15 minutes
const LOCK_MS = 15 * 60 * 1000; // then the email is locked for 15 minutes

const attempts = new Map(); // email -> { failures: [times], lockedUntil }

const keyOf = (email) => String(email || "").trim().toLowerCase();

function entryFor(email, now) {
  const key = keyOf(email);
  const entry = attempts.get(key) || { failures: [], lockedUntil: 0 };
  entry.failures = entry.failures.filter((t) => now - t < WINDOW_MS);
  return { key, entry };
}

// Milliseconds until this email can try again (0 = not locked)
function lockedFor(email, now = Date.now()) {
  const { entry } = entryFor(email, now);
  return Math.max(0, entry.lockedUntil - now);
}

// A wrong password (or an email with no account, counted the same so it can't be told apart).
// Returns how long the email is now locked for (0 = not locked yet).
function recordFailure(email, now = Date.now()) {
  const { key, entry } = entryFor(email, now);
  entry.failures.push(now);
  if (entry.failures.length >= MAX_FAILURES) {
    entry.lockedUntil = now + LOCK_MS;
    entry.failures = [];
  }
  attempts.set(key, entry);
  if (attempts.size > 10000) prune(now);
  return Math.max(0, entry.lockedUntil - now);
}

// Logged in: start counting again from zero
function recordSuccess(email) {
  attempts.delete(keyOf(email));
}

function prune(now = Date.now()) {
  for (const [key, entry] of attempts) {
    if (entry.lockedUntil <= now && entry.failures.every((t) => now - t >= WINDOW_MS)) attempts.delete(key);
  }
}

// Tests and the E2E fixture server start each run from a clean slate
function reset() {
  attempts.clear();
}

module.exports = { MAX_FAILURES, WINDOW_MS, LOCK_MS, lockedFor, recordFailure, recordSuccess, reset };
