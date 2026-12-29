-- Visit records / EMR-lite (FR-3.1)
CREATE TABLE visits (
  id              SERIAL PRIMARY KEY,
  patient_id      INTEGER NOT NULL REFERENCES patients (id),
  doctor_id       INTEGER NOT NULL REFERENCES users (id),
  appointment_id  INTEGER REFERENCES appointments (id),
  visit_date      DATE NOT NULL,
  chief_complaint TEXT,
  symptoms        TEXT,
  diagnosis       TEXT,
  vitals          JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes           TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  created_by      INTEGER REFERENCES users (id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_visits_patient ON visits (patient_id, visit_date DESC);
CREATE INDEX idx_visits_doctor ON visits (doctor_id);

-- Structured prescriptions (FR-3.2)
CREATE TABLE prescriptions (
  id           SERIAL PRIMARY KEY,
  visit_id     INTEGER NOT NULL REFERENCES visits (id) ON DELETE CASCADE,
  drug         TEXT NOT NULL,
  dosage       TEXT NOT NULL,
  frequency    TEXT NOT NULL,
  duration     TEXT NOT NULL,
  instructions TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_prescriptions_visit ON prescriptions (visit_id);

-- Lab/test orders with results & attachments (FR-3.3)
CREATE TABLE test_orders (
  id                SERIAL PRIMARY KEY,
  visit_id          INTEGER NOT NULL REFERENCES visits (id) ON DELETE CASCADE,
  test_name         TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ordered'
                      CHECK (status IN ('ordered', 'resulted')),
  result_text       TEXT,
  attachment_path   TEXT,
  attachment_name   TEXT,
  resulted_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_test_orders_visit ON test_orders (visit_id);
