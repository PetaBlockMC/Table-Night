-- Game news is a choice of its own. An address recovers games only once confirmed for that, which recover_email
-- records: those from before were only ever given for news.
ALTER TABLE subscribers ADD COLUMN news INTEGER NOT NULL DEFAULT 1;
ALTER TABLE subscribers ADD COLUMN recover_email TEXT;
CREATE INDEX subscribers_by_recovery ON subscribers (recover_email);
-- Waiting to be confirmed. The address in use stays until then.
CREATE TABLE new_addresses (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  news INTEGER NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  expires TEXT NOT NULL
);
-- Short-lived keys, stored as hashes: 'mail' is in the email and opens once, 'page' is the open page's own.
CREATE TABLE recoveries (
  key_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  email TEXT NOT NULL,
  expires TEXT NOT NULL
);
