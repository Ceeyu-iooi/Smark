-- V1 bootstrap, additive and idempotent. Never drop or rewrite existing user data.
CREATE TABLE IF NOT EXISTS schemaVersion (
  versionNumber INT PRIMARY KEY,
  installedAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS importBatch (
  id CHAR(36) PRIMARY KEY,
  fileName VARCHAR(255) NOT NULL,
  summaryJson JSON NOT NULL,
  createdAt VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS textDocument (
  id CHAR(36) PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  rowVersion BIGINT NOT NULL DEFAULT 1,
  currentRevisionId CHAR(36) NOT NULL,
  currentSnapshotId CHAR(36) NULL,
  sourceJson JSON NOT NULL,
  createdAt VARCHAR(32) NOT NULL,
  updatedAt VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS textRevision (
  id CHAR(36) PRIMARY KEY,
  documentId CHAR(36) NOT NULL,
  revisionNumber INT NOT NULL,
  textBody MEDIUMTEXT NOT NULL,
  textHash CHAR(64) NOT NULL,
  createdAt VARCHAR(32) NOT NULL,
  CONSTRAINT revisionDocument FOREIGN KEY (documentId) REFERENCES textDocument(id),
  UNIQUE KEY documentRevision (documentId, revisionNumber)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS annotationJob (
  id CHAR(36) PRIMARY KEY,
  documentId CHAR(36) NOT NULL,
  revisionId CHAR(36) NOT NULL,
  previousJobId CHAR(36) NULL,
  provider VARCHAR(40) NOT NULL,
  state VARCHAR(32) NOT NULL,
  requestJson JSON NOT NULL,
  responseJson JSON NULL,
  errorMessage VARCHAR(300) NULL,
  createdAt VARCHAR(32) NOT NULL,
  updatedAt VARCHAR(32) NOT NULL,
  CONSTRAINT jobDocument FOREIGN KEY (documentId) REFERENCES textDocument(id),
  CONSTRAINT jobRevision FOREIGN KEY (revisionId) REFERENCES textRevision(id),
  KEY jobsByDocument (documentId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS annotationSnapshot (
  id CHAR(36) PRIMARY KEY,
  documentId CHAR(36) NOT NULL,
  revisionId CHAR(36) NOT NULL,
  producerKind VARCHAR(16) NOT NULL,
  baseSnapshotId CHAR(36) NULL,
  jobId CHAR(36) NULL,
  layersJson JSON NOT NULL,
  createdAt VARCHAR(32) NOT NULL,
  CONSTRAINT snapshotDocument FOREIGN KEY (documentId) REFERENCES textDocument(id),
  CONSTRAINT snapshotRevision FOREIGN KEY (revisionId) REFERENCES textRevision(id),
  CONSTRAINT snapshotBase FOREIGN KEY (baseSnapshotId) REFERENCES annotationSnapshot(id),
  CONSTRAINT snapshotJob FOREIGN KEY (jobId) REFERENCES annotationJob(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
INSERT IGNORE INTO schemaVersion(versionNumber) VALUES (1);

-- Additive collaboration schema. Existing text and snapshot identities remain unchanged.
CREATE TABLE IF NOT EXISTS workspaceUser (
  id CHAR(36) PRIMARY KEY, username VARCHAR(64) NOT NULL UNIQUE,
  passwordHash VARCHAR(180) NOT NULL, role VARCHAR(16) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE, createdAt VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS workspaceSession (
  tokenHash CHAR(64) PRIMARY KEY, userId CHAR(36) NOT NULL, expiresAt BIGINT NOT NULL,
  KEY sessionExpiry (expiresAt), FOREIGN KEY (userId) REFERENCES workspaceUser(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS annotationAssignment (
  id CHAR(36) PRIMARY KEY, documentId CHAR(36) NOT NULL UNIQUE,
  assigneeId CHAR(36) NOT NULL, reviewerId CHAR(36) NULL,
  state VARCHAR(16) NOT NULL, snapshotId CHAR(36) NULL, reviewNote VARCHAR(1000) NOT NULL DEFAULT '',
  rowVersion BIGINT NOT NULL DEFAULT 1, updatedAt VARCHAR(32) NOT NULL,
  KEY assigneeState (assigneeId,state), KEY reviewerState (reviewerId,state),
  FOREIGN KEY (documentId) REFERENCES textDocument(id),
  FOREIGN KEY (assigneeId) REFERENCES workspaceUser(id), FOREIGN KEY (reviewerId) REFERENCES workspaceUser(id),
  FOREIGN KEY (snapshotId) REFERENCES annotationSnapshot(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS assignmentEvent (
  id CHAR(36) PRIMARY KEY, assignmentId CHAR(36) NOT NULL, actorId CHAR(36) NOT NULL,
  fromState VARCHAR(16) NOT NULL, toState VARCHAR(16) NOT NULL, snapshotId CHAR(36) NOT NULL,
  note VARCHAR(1000) NOT NULL, createdAt VARCHAR(32) NOT NULL,
  KEY assignmentHistory (assignmentId,createdAt),
  FOREIGN KEY (assignmentId) REFERENCES annotationAssignment(id), FOREIGN KEY (actorId) REFERENCES workspaceUser(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
INSERT IGNORE INTO schemaVersion(versionNumber) VALUES (2);

-- 2026-12-10 performance schema (additive, idempotent, no destructive rewrite).
-- Indexes are NOT declared here: MySQL 8 has no portable CREATE INDEX IF NOT EXISTS, so
-- io.smark.data.SchemaIndexes installs them at startup after checking
-- information_schema.STATISTICS. Re-running against an existing production database is safe.
--   textDocument(archived, updatedAt DESC, id)          -> documentsByArchiveUpdated
--   annotationSnapshot(documentId, createdAt DESC, id)  -> snapshotsByDocument
--
-- Per-snapshot derived counters let GET /statistics aggregate in SQL instead of parsing every
-- layersJson in Java. They are written in the same transaction as the snapshot
-- (WorkspaceService.saveSnapshot) and backfilled once for pre-existing snapshots at startup
-- (SnapshotMetricsStore.backfill). Existing columns are untouched; layersJson stays authoritative.
CREATE TABLE IF NOT EXISTS snapshotMetrics (
  snapshotId CHAR(36) NOT NULL,
  documentId CHAR(36) NOT NULL,
  revisionId CHAR(36) NOT NULL,
  task VARCHAR(32) NOT NULL,
  itemCount INT NOT NULL,
  PRIMARY KEY (snapshotId, task),
  KEY metricsByDocument (documentId),
  CONSTRAINT metricsSnapshot FOREIGN KEY (snapshotId) REFERENCES annotationSnapshot(id),
  CONSTRAINT metricsDocument FOREIGN KEY (documentId) REFERENCES textDocument(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS snapshotLabelCount (
  snapshotId CHAR(36) NOT NULL,
  documentId CHAR(36) NOT NULL,
  revisionId CHAR(36) NOT NULL,
  task VARCHAR(32) NOT NULL,
  label VARCHAR(80) NOT NULL,
  itemCount INT NOT NULL,
  PRIMARY KEY (snapshotId, task, label),
  KEY labelsByDocument (documentId),
  CONSTRAINT labelsSnapshot FOREIGN KEY (snapshotId) REFERENCES annotationSnapshot(id),
  CONSTRAINT labelsDocument FOREIGN KEY (documentId) REFERENCES textDocument(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS snapshotKeywordCount (
  snapshotId CHAR(36) NOT NULL,
  documentId CHAR(36) NOT NULL,
  revisionId CHAR(36) NOT NULL,
  itemText VARCHAR(255) NOT NULL,
  itemCount INT NOT NULL,
  PRIMARY KEY (snapshotId, itemText),
  KEY keywordsByDocument (documentId),
  CONSTRAINT keywordsSnapshot FOREIGN KEY (snapshotId) REFERENCES annotationSnapshot(id),
  CONSTRAINT keywordsDocument FOREIGN KEY (documentId) REFERENCES textDocument(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
INSERT IGNORE INTO schemaVersion(versionNumber) VALUES (3);

CREATE TABLE IF NOT EXISTS workspaceAvatar (
  userId VARCHAR(36) PRIMARY KEY,
  avatar TINYINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
-- Normalized 192px PNG, at most one per account; choosing a preset removes it.
CREATE TABLE IF NOT EXISTS workspaceAvatarUpload (
  userId VARCHAR(36) PRIMARY KEY,
  revision CHAR(36) NOT NULL,
  imagePng MEDIUMBLOB NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE IF NOT EXISTS versionAuthor (
  versionId CHAR(36) PRIMARY KEY,
  username VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- One row per user and edition, including the standalone workspace's local identity.
CREATE TABLE IF NOT EXISTS workspaceNotice (
  userId VARCHAR(36) NOT NULL,
  edition VARCHAR(64) NOT NULL,
  seenAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (userId, edition)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- Private, bounded dialogue per account and document. "local" is the single-user principal.
CREATE TABLE IF NOT EXISTS documentChat (
  documentId CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  turnVersion CHAR(36) NOT NULL,
  historyJson JSON NOT NULL,
  PRIMARY KEY (documentId,userId),
  CONSTRAINT chatDocument FOREIGN KEY (documentId) REFERENCES textDocument(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- Closed dispatch is an audit receipt, not a live assignment. Restoring a text never reopens it.
CREATE TABLE IF NOT EXISTS recycledAssignment (
  id CHAR(36) PRIMARY KEY, documentId CHAR(36) NOT NULL, closedBy VARCHAR(64) NOT NULL,
  closedAt VARCHAR(32) NOT NULL, assignmentJson JSON NOT NULL, eventsJson JSON NOT NULL,
  KEY recycledAssignmentDocument(documentId),
  CONSTRAINT recycledAssignmentDocumentFK FOREIGN KEY(documentId) REFERENCES textDocument(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- Stable author identity for new revisions. Legacy name-only records use initials, never an unrelated account.
CREATE TABLE IF NOT EXISTS versionAuthorIdentity (
  versionId CHAR(36) PRIMARY KEY, userId VARCHAR(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- Record the authenticated submitting account separately from the model request.
CREATE TABLE IF NOT EXISTS annotationJobAuthor (
  jobId CHAR(36) PRIMARY KEY, userId CHAR(36) NOT NULL,
  FOREIGN KEY (jobId) REFERENCES annotationJob(id) ON DELETE CASCADE,
  FOREIGN KEY (userId) REFERENCES workspaceUser(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
