-- Cached Bank of Ghana interbank middle rates. Documents stay in cedis.
CREATE TABLE fx_rates (
  id TEXT PRIMARY KEY,
  fetched_at TEXT NOT NULL,
  rate_date TEXT NOT NULL,
  source TEXT NOT NULL,
  data TEXT NOT NULL
);
