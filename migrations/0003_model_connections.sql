CREATE TABLE IF NOT EXISTS model_connections (
  id TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL UNIQUE REFERENCES sessions(token_hash) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('openai', 'openrouter')),
  model TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS model_connections_expiry ON model_connections(expires_at);
CREATE TABLE IF NOT EXISTS job_model_connections (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES model_connections(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS job_model_connections_connection ON job_model_connections(connection_id, profile_id);
