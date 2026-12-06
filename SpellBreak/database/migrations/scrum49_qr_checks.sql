-- SCRUM-49: QR payment check. One row per QR a customer scanned: who it really pays, what they said
-- it was for, what SpellBreak said, and what they did (paid, cancelled or reported).
-- Run once. Safe to run again: it only creates the table if it is missing.
USE FSDP;
GO

IF OBJECT_ID('dbo.QrChecks', 'U') IS NULL
BEGIN
    CREATE TABLE QrChecks (
        id             INT IDENTITY(1,1) PRIMARY KEY,
        user_id        INT           NOT NULL REFERENCES Users(id),
        payload        NVARCHAR(1000) NOT NULL,      -- what the QR says (synthetic QR codes only)
        qr_kind        VARCHAR(20)   NOT NULL,       -- paynow, website, invalid, other_payment, text
        payee_type     VARCHAR(10)   NULL,           -- uen (registered business) or mobile (a person)
        payee_account  VARCHAR(50)   NULL,           -- e.g. 'PayNow UEN 201912345K'
        payee_name     VARCHAR(100)  NULL,
        amount         DECIMAL(12,2) NULL,
        purpose        VARCHAR(20)   NULL,           -- gov, charity, shop, person
        verdict        VARCHAR(10)   NOT NULL,       -- stop, pause, gentle, ok, ask
        verdict_code   VARCHAR(40)   NOT NULL,
        protection_on  BIT           NOT NULL DEFAULT 1,
        user_action    VARCHAR(20)   NULL CHECK (user_action IN ('paid', 'cancelled', 'reported')),
        transfer_id    INT           NULL REFERENCES Transfers(id),
        case_id        INT           NULL REFERENCES Cases(id),
        created_at     DATETIME2     NOT NULL DEFAULT SYSDATETIME(),
        decided_at     DATETIME2     NULL
    );
    CREATE INDEX IX_QrChecks_payee ON QrChecks (payee_account);
END
GO
