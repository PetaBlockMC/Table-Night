-- Pictures in updates and wiki pages. The bytes are in the PICTURES bucket, under the same id.
CREATE TABLE images (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  last_used TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX images_by_campaign ON images (campaign_id);
