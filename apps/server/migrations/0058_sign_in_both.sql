-- Asking for both at sign-in (the emailed code and the authenticator app): 0 no, 1 the person
-- chose it, 2 an admin requires it.
ALTER TABLE totp_factors ADD COLUMN require_both INTEGER NOT NULL DEFAULT 0;
