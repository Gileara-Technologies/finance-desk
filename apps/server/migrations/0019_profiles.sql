-- Profile photos: each person's picture, shown beside their name across Centra. Kept small
-- (a square JPEG made in the app), so it lives in the database with everything else.
CREATE TABLE user_photos (
  email_norm TEXT PRIMARY KEY REFERENCES users (email_norm),
  content_type TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- When the person finished setting up their profile the first time they signed in.
ALTER TABLE users ADD COLUMN onboarded_at TEXT;
