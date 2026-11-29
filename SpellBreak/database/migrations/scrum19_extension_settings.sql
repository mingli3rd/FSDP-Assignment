-- SCRUM-19: each customer's SpellBreak extension settings, saved to their account
-- (used by the mobile app, the Extension settings page and the Smart Pause check).
-- Run once. Safe to run again: it only creates the table if it is missing.
USE FSDP;
GO

IF OBJECT_ID('dbo.ExtensionSettings', 'U') IS NULL
BEGIN
    CREATE TABLE ExtensionSettings (
        user_id           INT       NOT NULL PRIMARY KEY REFERENCES Users(id),
        extension_on      BIT       NOT NULL DEFAULT 0,   -- the customer turned the extension on
        smart_pause       BIT       NOT NULL DEFAULT 1,
        payment_check     BIT       NOT NULL DEFAULT 1,   -- "Verify first" inside payments
        qr_check          BIT       NOT NULL DEFAULT 1,
        login_guard       BIT       NOT NULL DEFAULT 1,
        statement_shield  BIT       NOT NULL DEFAULT 1,
        second_session    BIT       NOT NULL DEFAULT 0,
        pause_threshold   TINYINT   NOT NULL DEFAULT 2 CHECK (pause_threshold BETWEEN 1 AND 3),
        updated_at        DATETIME2 NOT NULL DEFAULT SYSDATETIME()
    );
END
GO
