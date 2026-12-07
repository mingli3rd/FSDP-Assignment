// Unit test for the security headers on every response
const { securityHeaders } = require("../../middlewares/securityHeaders");

describe("securityHeaders", () => {
  it("stops framing and file-type guessing, then carries on", () => {
    const res = { set: jest.fn() };
    const next = jest.fn();

    securityHeaders({}, res, next);

    const headers = res.set.mock.calls[0][0];
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(next).toHaveBeenCalledTimes(1);
  });
});
