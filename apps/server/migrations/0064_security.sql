-- Security options (Release E): how a session was started, and the devices each person has used.
-- A role that must use a passkey is held to it by the way the session began; a device seen for the
-- first time is what raises the "new sign-in" alert.
ALTER TABLE sessions ADD COLUMN method TEXT NOT NULL DEFAULT '';

CREATE TABLE known_devices (
  email_norm TEXT NOT NULL,
  device TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (email_norm, device)
);
