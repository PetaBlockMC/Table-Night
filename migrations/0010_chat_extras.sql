-- What a picture is for: 'page' (updates and wiki), 'talk' or 'avatar'.
ALTER TABLE images ADD COLUMN kind TEXT NOT NULL DEFAULT 'page';
-- The id of their picture, if they chose one.
ALTER TABLE members ADD COLUMN avatar TEXT;
