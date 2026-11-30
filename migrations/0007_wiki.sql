CREATE TABLE wiki_sections (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  position INTEGER NOT NULL,
  UNIQUE (campaign_id, name)
);
CREATE TABLE wiki_pages (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  section_id TEXT NOT NULL REFERENCES wiki_sections(id),
  title TEXT NOT NULL,
  doc TEXT NOT NULL,
  -- Title, line break, then the words, in lower case. Only for searching.
  text TEXT NOT NULL,
  cover TEXT,
  cover_alt TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX wiki_pages_by_campaign ON wiki_pages (campaign_id, section_id, position);
CREATE INDEX wiki_pages_by_section ON wiki_pages (section_id);
