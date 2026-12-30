-- Single-row clinic settings (FR-6.2)
CREATE TABLE clinic_settings (
  id            INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name          TEXT NOT NULL DEFAULT 'Clinic',
  phone         TEXT,
  email         TEXT,
  address       TEXT,
  working_hours TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO clinic_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
