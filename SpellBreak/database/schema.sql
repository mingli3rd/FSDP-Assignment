-- SpellBreak database schema (MSSQL)
-- Run in SSMS. Creates all SpellBreak tables inside the FSDP database.

USE FSDP;
GO

-- Customers and OCBC employees (simulated accounts only, no real customer data)
CREATE TABLE Users (
    id             INT IDENTITY(1,1) PRIMARY KEY,
    name           VARCHAR(100) NOT NULL,
    email          VARCHAR(255) NOT NULL UNIQUE,
    password_hash  VARCHAR(255) NOT NULL,
    role           VARCHAR(20)  NOT NULL CHECK (role IN ('customer', 'employee')),
    created_at     DATETIME2    NOT NULL DEFAULT SYSDATETIME()
);

-- Synthetic scam and legitimate scenarios (AI voice + deepfake only)
CREATE TABLE Scenarios (
    id                  INT IDENTITY(1,1) PRIMARY KEY,
    title               VARCHAR(150) NOT NULL,
    channel             VARCHAR(20)  NOT NULL CHECK (channel IN ('voice_call', 'voice_note', 'video_call', 'video')),
    is_scam             BIT          NOT NULL,
    impersonated_party  VARCHAR(100) NULL,      -- e.g. 'OCBC staff', 'family member', 'boss'
    scam_type           VARCHAR(50)  NULL,      -- e.g. 'voice_clone_family', 'deepfake_executive'
    transcript          NVARCHAR(MAX) NULL,
    media_url           VARCHAR(500) NULL,
    created_at          DATETIME2    NOT NULL DEFAULT SYSDATETIME()
);

-- Each time a user checks a suspicious call / clip (Context Checker + Risk Explainer)
CREATE TABLE ContentChecks (
    id           INT IDENTITY(1,1) PRIMARY KEY,
    user_id      INT NOT NULL REFERENCES Users(id),
    scenario_id  INT NULL REFERENCES Scenarios(id),
    media_type   VARCHAR(10)  NOT NULL CHECK (media_type IN ('text', 'image', 'audio', 'video')),
    media_url    VARCHAR(500) NULL,
    transcript   NVARCHAR(MAX) NULL,
    ai_score     DECIMAL(5,2) NULL,             -- 0-100: AI confidence in the risk level
    risk_level   VARCHAR(10)  NULL CHECK (risk_level IN ('low', 'medium', 'high')),
    signals      NVARCHAR(MAX) NULL,            -- JSON: tricks (with quotes), extracted links/numbers, AI indicators
    explanation  NVARCHAR(MAX) NULL,            -- JSON: claimed identity, requested action, safe actions
    scam_type    VARCHAR(50)  NULL,             -- matches SCAM_TYPES in services/ai/scamSchema.js
    source       VARCHAR(30)  NULL,             -- where the customer got it, e.g. SMS, WhatsApp
    created_at   DATETIME2    NOT NULL DEFAULT SYSDATETIME()
);

-- Simulated bank transfers (where Smart Pause steps in)
CREATE TABLE Transfers (
    id               INT IDENTITY(1,1) PRIMARY KEY,
    user_id          INT NOT NULL REFERENCES Users(id),
    payee_name       VARCHAR(100)  NOT NULL,
    payee_account    VARCHAR(50)   NOT NULL,    -- fake account numbers only
    amount           DECIMAL(12,2) NOT NULL CHECK (amount > 0),
    status           VARCHAR(20)   NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'paused', 'completed', 'cancelled')),
    linked_check_id  INT NULL REFERENCES ContentChecks(id),
    created_at       DATETIME2     NOT NULL DEFAULT SYSDATETIME()
);

-- SCRUM-19: one simulated bank account per customer (fake balances only)
CREATE TABLE BankAccounts (
    user_id       INT           NOT NULL PRIMARY KEY REFERENCES Users(id),
    account_name  VARCHAR(50)   NOT NULL DEFAULT '360 Account',
    balance       DECIMAL(12,2) NOT NULL CHECK (balance >= 0),
    created_at    DATETIME2     NOT NULL DEFAULT SYSDATETIME()
);

-- SCRUM-19: payees a customer has added (fake account numbers only)
CREATE TABLE SavedPayees (
    id             INT IDENTITY(1,1) PRIMARY KEY,
    user_id        INT          NOT NULL REFERENCES Users(id),
    payee_name     VARCHAR(100) NOT NULL,
    payee_account  VARCHAR(50)  NOT NULL,
    added_at       DATETIME2    NOT NULL DEFAULT SYSDATETIME()
);
CREATE INDEX IX_SavedPayees_user ON SavedPayees (user_id);
CREATE INDEX IX_Transfers_user_created ON Transfers (user_id, created_at DESC);

-- SCRUM-19: each customer's SpellBreak extension settings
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

-- Smart Pause: every time a transfer is interrupted, and what the user did
CREATE TABLE PauseEvents (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    transfer_id     INT NOT NULL REFERENCES Transfers(id),
    trigger_reason  VARCHAR(255) NOT NULL,
    user_action     VARCHAR(20)  NULL CHECK (user_action IN ('verified', 'cancelled', 'proceeded', 'reported')),
    paused_at       DATETIME2    NOT NULL DEFAULT SYSDATETIME(),
    resolved_at     DATETIME2    NULL
);

-- Official verification journey (call back via official channel)
CREATE TABLE Verifications (
    id             INT IDENTITY(1,1) PRIMARY KEY,
    user_id        INT NOT NULL REFERENCES Users(id),
    check_id       INT NULL REFERENCES ContentChecks(id),
    claimed_party  VARCHAR(100) NOT NULL,
    method         VARCHAR(20)  NOT NULL CHECK (method IN ('official_hotline', 'in_app_message', 'branch')),
    outcome        VARCHAR(20)  NULL CHECK (outcome IN ('confirmed_legit', 'confirmed_scam', 'unreachable')),
    created_at     DATETIME2    NOT NULL DEFAULT SYSDATETIME()
);

-- Reported cases for the Employee Triage Dashboard
CREATE TABLE Cases (
    id           INT IDENTITY(1,1) PRIMARY KEY,
    reporter_id  INT NOT NULL REFERENCES Users(id),
    assigned_to  INT NULL REFERENCES Users(id),       -- employee handling the case
    check_id     INT NULL REFERENCES ContentChecks(id),
    transfer_id  INT NULL REFERENCES Transfers(id),
    status       VARCHAR(20) NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new', 'in_review', 'escalated', 'closed')),
    priority     VARCHAR(10) NOT NULL DEFAULT 'medium'
                 CHECK (priority IN ('low', 'medium', 'high')),
    summary      NVARCHAR(MAX) NULL,
    resolution   VARCHAR(20)   NULL CHECK (resolution IN ('released', 'scam')),  -- set when status = 'closed'
    risk_score   INT           NULL CHECK (risk_score BETWEEN 0 AND 100),
    amount       DECIMAL(12,2) NULL CHECK (amount >= 0),
    amount_note  NVARCHAR(150) NULL,            -- e.g. 'S$4,800 to new payee'
    scam_type    VARCHAR(50)   NULL,            -- e.g. 'E-commerce', 'Impersonation'
    looks_like   NVARCHAR(150) NULL,            -- e.g. 'Voice-clone boss'
    source       NVARCHAR(100) NULL,            -- e.g. 'Extension, Smart Pause'
    evidence     NVARCHAR(MAX) NULL,            -- what the customer chose to submit
    signals      NVARCHAR(MAX) NULL,            -- JSON array of red flags
    created_at   DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updated_at   DATETIME2 NOT NULL DEFAULT SYSDATETIME()
);
CREATE INDEX IX_Cases_status_risk ON Cases (status, risk_score DESC);

-- Evidence + escalation audit trail for each case
CREATE TABLE CaseEvents (
    id             INT IDENTITY(1,1) PRIMARY KEY,
    case_id        INT NOT NULL REFERENCES Cases(id),
    actor_user_id  INT NULL REFERENCES Users(id),
    event_type     VARCHAR(20) NOT NULL
                   CHECK (event_type IN ('created', 'note', 'status_change', 'evidence_added', 'escalated')),
    details        NVARCHAR(MAX) NULL,          -- JSON: {"action":"release","from":"new","to":"closed","note":"..."}
    created_at     DATETIME2 NOT NULL DEFAULT SYSDATETIME()
);

-- SCRUM-55: deepfake scan results, cached by file hash (only scores, never the media)
CREATE TABLE DeepfakeScans (
    file_hash   CHAR(64)      NOT NULL PRIMARY KEY,   -- sha256 of the uploaded file
    provider    VARCHAR(30)   NOT NULL,               -- e.g. 'sightengine'
    result      NVARCHAR(MAX) NOT NULL,               -- JSON: scores per frame, video / image score and level
    created_at  DATETIME2     NOT NULL DEFAULT SYSDATETIME()
);
GO

-- SCRUM-28: Known AI-scam library. The rows are loaded by migrations/scrum28_scam_library.sql
CREATE TABLE ScamTypes (
    code          VARCHAR(40)   NOT NULL PRIMARY KEY,   -- same names as SCAM_TYPES in services/ai/scamSchema.js
    name          NVARCHAR(100) NOT NULL,
    explanation   NVARCHAR(400) NOT NULL,
    channels      VARCHAR(100)  NOT NULL,               -- e.g. 'video_call,voice_call,message'
    who_words     NVARCHAR(MAX) NOT NULL,               -- JSON array of strings
    usual_tricks  NVARCHAR(MAX) NOT NULL,               -- JSON array of { name, words }
    sort_order    INT           NOT NULL DEFAULT 0,
    updated_at    DATETIME2     NOT NULL DEFAULT SYSDATETIME()
);

-- SCRUM-49: every payment QR a customer scanned, what SpellBreak said, and what they did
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
