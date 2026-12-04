-- Each session keeps its person's normalised address, so a signed-in request can check the
-- session, the approved list, the units and the person's roles in one database trip.
-- Sessions started before this have none; the first request on each fills it in.
ALTER TABLE sessions ADD COLUMN email_norm TEXT;
