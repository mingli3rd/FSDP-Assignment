// Unit tests for register / login / logout / me, with the model, bcrypt and jwt mocked (BED style)
jest.mock("../../models/userModel");
jest.mock("bcrypt", () => ({ hash: jest.fn(), compare: jest.fn() }));
jest.mock("jsonwebtoken", () => ({ sign: jest.fn(), verify: jest.fn() }));

const authController = require("../../controllers/authController");
const userModel = require("../../models/userModel");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const loginAttempts = require("../../services/loginAttempts");

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.cookie = jest.fn().mockReturnValue(res);
  res.clearCookie = jest.fn().mockReturnValue(res);
  res.set = jest.fn().mockReturnValue(res);
  return res;
}

describe("authController", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    loginAttempts.reset();
    process.env.JWT_SECRET = "test-secret";
    delete process.env.NODE_ENV;
  });

  describe("register", () => {
    const body = { name: "New Customer", email: "new@spellbreak.test", password: "Demo@1234" };

    it("creates a customer with a hashed password and returns 201", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue(null);
      bcrypt.hash.mockResolvedValue("hashed");
      userModel.createUser.mockResolvedValue(15);
      const res = mockRes();

      await authController.register({ body }, res);

      expect(bcrypt.hash).toHaveBeenCalledWith("Demo@1234", 10);
      expect(userModel.createUser).toHaveBeenCalledWith("New Customer", "new@spellbreak.test", "hashed");
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ id: 15, message: "Account created. You can now log in." });
    });

    it("returns 409 when the email is already used", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue({ id: 1 });
      const res = mockRes();

      await authController.register({ body }, res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(userModel.createUser).not.toHaveBeenCalled();
    });

    it("returns 500 when the database fails", async () => {
      userModel.getUserAuthByEmail.mockRejectedValue(new Error("db down"));
      const res = mockRes();

      await authController.register({ body }, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Error creating account" });
    });
  });

  describe("login", () => {
    const user = { id: 3, name: "Jason Tan", email: "jason.tan@spellbreak.test", password_hash: "h", role: "customer" };

    it("sets an HTTP-only token cookie and returns the user without the password hash", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue(user);
      bcrypt.compare.mockResolvedValue(true);
      jwt.sign.mockReturnValue("signed-token");
      const res = mockRes();

      await authController.login({ body: { email: user.email, password: "Demo@1234" } }, res);

      expect(jwt.sign).toHaveBeenCalledWith({ id: 3, email: user.email, role: "customer" }, "test-secret", { expiresIn: "1d" });
      expect(res.cookie).toHaveBeenCalledWith("token", "signed-token", expect.objectContaining({ httpOnly: true, sameSite: "lax" }));
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        message: "Logged in",
        user: { id: 3, name: "Jason Tan", email: user.email, role: "customer" },
      });
    });

    it("returns the same 401 message for an unknown email and a wrong password", async () => {
      userModel.getUserAuthByEmail.mockResolvedValueOnce(null);
      const res1 = mockRes();
      await authController.login({ body: { email: "nobody@spellbreak.test", password: "x" } }, res1);

      userModel.getUserAuthByEmail.mockResolvedValueOnce(user);
      bcrypt.compare.mockResolvedValueOnce(false);
      const res2 = mockRes();
      await authController.login({ body: { email: user.email, password: "wrong" } }, res2);

      expect(res1.status).toHaveBeenCalledWith(401);
      expect(res2.status).toHaveBeenCalledWith(401);
      expect(res1.json).toHaveBeenCalledWith({ error: "Invalid email or password" });
      expect(res2.json).toHaveBeenCalledWith({ error: "Invalid email or password" });
      expect(res2.cookie).not.toHaveBeenCalled();
    });

    it("returns 500 when the database fails", async () => {
      userModel.getUserAuthByEmail.mockRejectedValue(new Error("db down"));
      const res = mockRes();

      await authController.login({ body: { email: user.email, password: "x" } }, res);

      expect(res.status).toHaveBeenCalledWith(500);
    });

    it("locks the email with 429 on the 5th wrong password, then doesn't even check the password", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue(user);
      bcrypt.compare.mockResolvedValue(false);
      const statuses = [];
      for (let i = 0; i < 5; i += 1) {
        const res = mockRes();
        await authController.login({ body: { email: user.email, password: "wrong" } }, res);
        statuses.push(res.status.mock.calls[0][0]);
      }
      expect(statuses).toEqual([401, 401, 401, 401, 429]);

      bcrypt.compare.mockClear();
      bcrypt.compare.mockResolvedValue(true); // even the right password waits
      const res = mockRes();
      await authController.login({ body: { email: user.email, password: "Demo@1234" } }, res);

      expect(res.status).toHaveBeenCalledWith(429);
      expect(res.set).toHaveBeenCalledWith("Retry-After", "900");
      expect(res.json.mock.calls[0][0].error).toContain("try again in 15 minutes");
      expect(bcrypt.compare).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it("counts unknown emails too, so the answer never shows which emails have accounts", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue(null);
      let res;
      for (let i = 0; i < 5; i += 1) {
        res = mockRes();
        await authController.login({ body: { email: "nobody@spellbreak.test", password: "x" } }, res);
      }
      expect(res.status).toHaveBeenCalledWith(429);
    });

    it("clears the count after a successful login", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue(user);
      jwt.sign.mockReturnValue("t");
      bcrypt.compare.mockResolvedValue(false);
      for (let i = 0; i < 4; i += 1) await authController.login({ body: { email: user.email, password: "wrong" } }, mockRes());
      bcrypt.compare.mockResolvedValueOnce(true);
      await authController.login({ body: { email: user.email, password: "Demo@1234" } }, mockRes());

      const res = mockRes();
      await authController.login({ body: { email: user.email, password: "wrong" } }, res);
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("only marks the cookie Secure (HTTPS only) in production", async () => {
      userModel.getUserAuthByEmail.mockResolvedValue(user);
      bcrypt.compare.mockResolvedValue(true);
      jwt.sign.mockReturnValue("t");

      const dev = mockRes();
      await authController.login({ body: { email: user.email, password: "Demo@1234" } }, dev);
      process.env.NODE_ENV = "production";
      const prod = mockRes();
      await authController.login({ body: { email: user.email, password: "Demo@1234" } }, prod);

      expect(dev.cookie.mock.calls[0][2].secure).toBe(false);
      expect(prod.cookie.mock.calls[0][2].secure).toBe(true);
    });
  });

  describe("logout", () => {
    it("clears the token cookie", () => {
      const res = mockRes();
      authController.logout({}, res);
      expect(res.clearCookie).toHaveBeenCalledWith("token", expect.objectContaining({ httpOnly: true }));
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  describe("getCurrentUser", () => {
    it("returns the logged-in user", async () => {
      const user = { id: 3, name: "Jason Tan", email: "jason.tan@spellbreak.test", role: "customer" };
      userModel.getUserById.mockResolvedValue(user);
      const res = mockRes();

      await authController.getCurrentUser({ user: { id: 3 } }, res);

      expect(userModel.getUserById).toHaveBeenCalledWith(3);
      expect(res.json).toHaveBeenCalledWith(user);
    });

    it("returns 404 when the account no longer exists", async () => {
      userModel.getUserById.mockResolvedValue(null);
      const res = mockRes();

      await authController.getCurrentUser({ user: { id: 99 } }, res);

      expect(res.status).toHaveBeenCalledWith(404);
    });

    it("returns 500 when the database fails", async () => {
      userModel.getUserById.mockRejectedValue(new Error("db down"));
      const res = mockRes();

      await authController.getCurrentUser({ user: { id: 3 } }, res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});
