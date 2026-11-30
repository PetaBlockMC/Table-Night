-- Extra private links minted for emails. Only hashes are stored, like the main links.
CREATE TABLE email_links (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires TEXT NOT NULL
);
CREATE INDEX email_links_by_member ON email_links (member_id);
