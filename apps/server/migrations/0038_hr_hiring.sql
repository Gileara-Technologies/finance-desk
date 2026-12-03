-- Centra HR 0.17, step 3: requesting a role through to hiring (docs/HR-0.17-PLAN.md, section C).
--
-- The request names a position (or asks for a new one), its requirements and whether to advertise
-- inside the group first. Once approved, HR writes and publishes the advert: everyone in Centra
-- sees it under Open roles, and after the inside-first date it also shows on the company's public
-- careers page. Applications carry where they came from and the applicant's CV. HR names an
-- interview panel; each interviewer records a score and notes. An accepted offer drafts the new
-- contract, which goes straight to signing because the offer chain already approved its terms.

ALTER TABLE vacancies ADD COLUMN position_id TEXT REFERENCES positions (id);
ALTER TABLE vacancies ADD COLUMN requirements TEXT NOT NULL DEFAULT '';
ALTER TABLE vacancies ADD COLUMN internal_first INTEGER NOT NULL DEFAULT 0;
-- The advert. 'none' until HR writes it; 'down' once taken down by hand or by filling/cancelling.
ALTER TABLE vacancies ADD COLUMN advert_status TEXT NOT NULL DEFAULT 'none' CHECK (advert_status IN ('none', 'draft', 'published', 'down'));
ALTER TABLE vacancies ADD COLUMN advert_summary TEXT NOT NULL DEFAULT '';
ALTER TABLE vacancies ADD COLUMN advert_duties TEXT NOT NULL DEFAULT '';
ALTER TABLE vacancies ADD COLUMN advert_requirements TEXT NOT NULL DEFAULT '';
ALTER TABLE vacancies ADD COLUMN advert_how_to_apply TEXT NOT NULL DEFAULT '';
ALTER TABLE vacancies ADD COLUMN advert_location TEXT NOT NULL DEFAULT '';
-- Until this day the role shows only inside Centra; from it, on the careers page too.
ALTER TABLE vacancies ADD COLUMN internal_until TEXT;
ALTER TABLE vacancies ADD COLUMN published_at TEXT;
ALTER TABLE vacancies ADD COLUMN published_by TEXT;
ALTER TABLE vacancies ADD COLUMN advert_down_note TEXT NOT NULL DEFAULT '';

-- An internal applicant is an employee already.
ALTER TABLE candidates ADD COLUMN employee_id TEXT REFERENCES employees (id);

-- Where the application came from, the applicant's note and CV, their consent, and the contract an
-- accepted offer drafted.
ALTER TABLE applications ADD COLUMN channel TEXT NOT NULL DEFAULT 'added' CHECK (channel IN ('added', 'internal', 'careers'));
ALTER TABLE applications ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN cv_key TEXT;
ALTER TABLE applications ADD COLUMN cv_name TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN cv_type TEXT NOT NULL DEFAULT '';
ALTER TABLE applications ADD COLUMN cv_size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN consent_at TEXT;
ALTER TABLE applications ADD COLUMN contract_doc_id TEXT;

-- The interview panel: one row for each interviewer HR names on an application.
CREATE TABLE interview_scores (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications (id),
  interviewer TEXT NOT NULL,
  interviewer_norm TEXT NOT NULL,
  interview_on TEXT,
  score INTEGER CHECK (score BETWEEN 1 AND 5),
  recommendation TEXT CHECK (recommendation IN ('hire', 'maybe', 'no')),
  notes TEXT NOT NULL DEFAULT '',
  submitted_at TEXT,
  named_by TEXT NOT NULL,
  named_at TEXT NOT NULL,
  UNIQUE (application_id, interviewer_norm)
);
CREATE INDEX interview_scores_interviewer ON interview_scores (interviewer_norm, submitted_at);

-- A contract document drafted from an accepted offer needs no second approval.
ALTER TABLE contract_documents ADD COLUMN offer_id TEXT REFERENCES offers (id);

CREATE INDEX vacancies_advert ON vacancies (advert_status, status);
