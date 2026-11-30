-- The rich text of an update (shared/richtext.ts). body stays its plain text, for emails and the Sage.
ALTER TABLE posts ADD COLUMN doc TEXT;
ALTER TABLE posts ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
