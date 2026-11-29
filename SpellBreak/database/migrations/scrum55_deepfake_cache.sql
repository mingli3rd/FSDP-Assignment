-- SCRUM-55: cache for deepfake scan results, so the same file is never scanned twice
-- (saves the Sightengine free-plan operations). Only scores are stored, never the media.
-- Safe to run again.

USE FSDP;
GO

IF OBJECT_ID('DeepfakeScans', 'U') IS NULL
BEGIN
    CREATE TABLE DeepfakeScans (
        file_hash   CHAR(64)      NOT NULL PRIMARY KEY,   -- sha256 of the uploaded file
        provider    VARCHAR(30)   NOT NULL,               -- e.g. 'sightengine'
        result      NVARCHAR(MAX) NOT NULL,               -- JSON: scores per frame, video / image score and level
        created_at  DATETIME2     NOT NULL DEFAULT SYSDATETIME()
    );
END
GO
