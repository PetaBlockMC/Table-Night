-- Daily message counts to cap AI cost. No message text and no per-person data. scope is a campaign id, or '*' for the whole site.
CREATE TABLE chat_usage (
  scope TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (scope, day)
) WITHOUT ROWID;
