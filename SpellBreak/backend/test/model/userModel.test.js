// Model tests in the BED style: mssql is mocked, so these check the parameters and what is returned
jest.mock("mssql");

const sql = require("mssql");
const userModel = require("../../models/userModel");

describe("userModel", () => {
  let mockRequest;
  let mockConnection;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRequest = {
      input: jest.fn().mockReturnThis(),
      query: jest.fn(),
    };
    mockConnection = {
      request: jest.fn().mockReturnValue(mockRequest),
      close: jest.fn().mockResolvedValue(undefined),
    };
    sql.connect.mockResolvedValue(mockConnection);
  });

  describe("createUser", () => {
    it("inserts a customer with parameters and returns the new id", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ id: 21 }] });

      const id = await userModel.createUser("New Customer", "new@spellbreak.test", "hashed");

      expect(mockRequest.input).toHaveBeenCalledWith("name", sql.VarChar, "New Customer");
      expect(mockRequest.input).toHaveBeenCalledWith("email", sql.VarChar, "new@spellbreak.test");
      expect(mockRequest.input).toHaveBeenCalledWith("password_hash", sql.VarChar, "hashed");
      expect(mockRequest.query.mock.calls[0][0]).toContain("'customer'");
      expect(id).toBe(21);
    });

    it("throws when the insert fails", async () => {
      mockRequest.query.mockRejectedValueOnce(new Error("Database Error"));
      await expect(userModel.createUser("a", "b@c.test", "h")).rejects.toThrow("Database Error");
    });
  });

  describe("getUserAuthByEmail", () => {
    it("returns the user with the password hash for login", async () => {
      const row = { id: 1, name: "Jason Tan", email: "jason.tan@spellbreak.test", password_hash: "h", role: "customer" };
      mockRequest.query.mockResolvedValueOnce({ recordset: [row] });

      const user = await userModel.getUserAuthByEmail(row.email);

      expect(mockRequest.input).toHaveBeenCalledWith("email", sql.VarChar, row.email);
      expect(user).toEqual(row);
    });

    it("returns null when the email isn't found", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [] });
      expect(await userModel.getUserAuthByEmail("nobody@spellbreak.test")).toBeNull();
    });
  });

  describe("getUserById", () => {
    it("never selects the password hash", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [{ id: 1, name: "Jason Tan" }] });

      await userModel.getUserById(1);

      expect(mockRequest.input).toHaveBeenCalledWith("id", sql.Int, 1);
      expect(mockRequest.query.mock.calls[0][0]).not.toContain("password_hash");
    });

    it("returns null when the user isn't found", async () => {
      mockRequest.query.mockResolvedValueOnce({ recordset: [] });
      expect(await userModel.getUserById(404)).toBeNull();
    });

    it("throws when the query fails", async () => {
      mockRequest.query.mockRejectedValueOnce(new Error("Database Error"));
      await expect(userModel.getUserById(1)).rejects.toThrow("Database Error");
    });
  });

  describe("setUserRole", () => {
    it("updates the role with parameters", async () => {
      mockRequest.query.mockResolvedValueOnce({ rowsAffected: [1] });

      await userModel.setUserRole(4, "employee");

      expect(mockRequest.input).toHaveBeenCalledWith("id", sql.Int, 4);
      expect(mockRequest.input).toHaveBeenCalledWith("role", sql.VarChar, "employee");
    });
  });
});
