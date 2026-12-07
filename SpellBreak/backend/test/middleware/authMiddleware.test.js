// Unit tests for the login cookie check and the customer / staff gates
jest.mock("jsonwebtoken");

const jwt = require("jsonwebtoken");
const { verifyToken, requireEmployee, requireCustomer } = require("../../middlewares/authMiddleware");

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("authMiddleware", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
  });

  describe("verifyToken", () => {
    it("returns 401 when there is no token cookie", () => {
      const req = { cookies: {} };
      const res = mockRes();
      const next = jest.fn();

      verifyToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: "Not authenticated. Please log in." });
      expect(next).not.toHaveBeenCalled();
      expect(jwt.verify).not.toHaveBeenCalled();
    });

    it("returns 401 when the token is invalid or expired", () => {
      jwt.verify.mockImplementation(() => {
        throw new Error("jwt expired");
      });
      const req = { cookies: { token: "bad" } };
      const res = mockRes();
      const next = jest.fn();

      verifyToken(req, res, next);

      expect(jwt.verify).toHaveBeenCalledWith("bad", "test-secret");
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: "Session expired or invalid. Please log in again." });
      expect(next).not.toHaveBeenCalled();
    });

    it("puts the decoded user on req.user and calls next for a valid token", () => {
      const payload = { id: 7, email: "jason.tan@spellbreak.test", role: "customer" };
      jwt.verify.mockReturnValue(payload);
      const req = { cookies: { token: "good" } };
      const res = mockRes();
      const next = jest.fn();

      verifyToken(req, res, next);

      expect(req.user).toEqual(payload);
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("requireEmployee", () => {
    it("lets staff through", () => {
      const next = jest.fn();
      requireEmployee({ user: { id: 1, role: "employee" } }, mockRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("blocks customers with 403", () => {
      const res = mockRes();
      const next = jest.fn();
      requireEmployee({ user: { id: 2, role: "customer" } }, res, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: "Access denied. Employee account required." });
      expect(next).not.toHaveBeenCalled();
    });

    it("blocks a request with no user (verifyToken not run) with 403", () => {
      const res = mockRes();
      const next = jest.fn();
      requireEmployee({}, res, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("requireCustomer", () => {
    it("lets customers through", () => {
      const next = jest.fn();
      requireCustomer({ user: { id: 2, role: "customer" } }, mockRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("blocks staff with 403", () => {
      const res = mockRes();
      const next = jest.fn();
      requireCustomer({ user: { id: 1, role: "employee" } }, res, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: "Access denied. Customer account required." });
      expect(next).not.toHaveBeenCalled();
    });

    it("blocks an unknown role with 403", () => {
      const res = mockRes();
      const next = jest.fn();
      requireCustomer({ user: { id: 3, role: "admin" } }, res, next);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
