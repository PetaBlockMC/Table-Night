ALTER TABLE campaigns ADD COLUMN info TEXT NOT NULL DEFAULT '';
CREATE TABLE games (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  time TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  UNIQUE (campaign_id, date)
);
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX posts_by_campaign ON posts (campaign_id, created_at);
-- One address per person. The confirm key is stored hashed; the leave key can only unsubscribe.
CREATE TABLE subscribers (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  confirm_hash TEXT UNIQUE,
  confirm_expires TEXT,
  leave_key TEXT NOT NULL UNIQUE
);
CREATE INDEX subscribers_by_campaign ON subscribers (campaign_id, active);
