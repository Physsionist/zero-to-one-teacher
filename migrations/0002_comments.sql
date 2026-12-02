CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  guide_id TEXT NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL, request TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(profile_id, guide_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS comments_owner_guide ON comments(profile_id, guide_id, created_at);
ALTER TABLE jobs ADD COLUMN comments_snapshot TEXT NOT NULL DEFAULT '[]';
ALTER TABLE jobs ADD COLUMN adaptation_result TEXT;
