-- SCRUM-19: Smart Pause. Adds each customer's (simulated) bank account and saved payees,
-- which the Smart Pause check compares new transfers against. The Transfers and PauseEvents
-- tables it also uses are already in schema.sql.
--
-- Run once. Safe to run again: it only creates what is missing.
-- Then run `npm run seed:pause` in SpellBreak/backend to load the synthetic demo accounts.
USE FSDP;
GO

-- One simulated bank account per customer (fake balances only)
IF OBJECT_ID('dbo.BankAccounts', 'U') IS NULL
BEGIN
    CREATE TABLE BankAccounts (
        user_id       INT           NOT NULL PRIMARY KEY REFERENCES Users(id),
        account_name  VARCHAR(50)   NOT NULL DEFAULT '360 Account',
        balance       DECIMAL(12,2) NOT NULL CHECK (balance >= 0),
        created_at    DATETIME2     NOT NULL DEFAULT SYSDATETIME()
    );
END
GO

-- Payees a customer has added (fake account numbers only)
IF OBJECT_ID('dbo.SavedPayees', 'U') IS NULL
BEGIN
    CREATE TABLE SavedPayees (
        id             INT IDENTITY(1,1) PRIMARY KEY,
        user_id        INT          NOT NULL REFERENCES Users(id),
        payee_name     VARCHAR(100) NOT NULL,
        payee_account  VARCHAR(50)  NOT NULL,
        added_at       DATETIME2    NOT NULL DEFAULT SYSDATETIME()
    );
    CREATE INDEX IX_SavedPayees_user ON SavedPayees (user_id);
END
GO

-- Looking up a customer's recent transfers
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Transfers_user_created')
    CREATE INDEX IX_Transfers_user_created ON Transfers (user_id, created_at DESC);
GO
