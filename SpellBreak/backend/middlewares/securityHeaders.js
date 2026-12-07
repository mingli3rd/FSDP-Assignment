// Security headers on every response (the platform, the API and the phone app server).
// They don't change how the pages work; they stop other sites from misusing them:
// - nobody can show SpellBreak inside a frame on their own site (clickjacking a "Pay" or "Release" button)
// - the browser won't guess file types (an uploaded file can't be run as a script)
// - links to other sites don't carry the full page address
function securityHeaders(req, res, next) {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
  });
  next();
}

module.exports = { securityHeaders };
