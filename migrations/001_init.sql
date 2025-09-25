CREATE TABLE IF NOT EXISTS work_entries (
  id SERIAL PRIMARY KEY,
  worked_date DATE NOT NULL,
  hours NUMERIC(5,2) NOT NULL CHECK (hours >= 0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_entries_date ON work_entries (worked_date);
