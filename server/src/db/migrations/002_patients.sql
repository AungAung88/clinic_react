-- Patients
CREATE TABLE patients (
  id                      SERIAL PRIMARY KEY,
  first_name              TEXT NOT NULL,
  last_name               TEXT NOT NULL,
  date_of_birth           DATE NOT NULL,
  gender                  TEXT NOT NULL DEFAULT 'unspecified'
                            CHECK (gender IN ('female', 'male', 'other', 'unspecified')),
  phone                   TEXT,
  email                   TEXT,
  address                 TEXT,
  emergency_contact_name  TEXT,
  emergency_contact_phone TEXT,
  national_id             TEXT,
  insurance_number        TEXT,
  notes                   TEXT,
  is_deleted              BOOLEAN NOT NULL DEFAULT FALSE,
  version                 INTEGER NOT NULL DEFAULT 1,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_patients_name ON patients (lower(first_name), lower(last_name));
CREATE INDEX idx_patients_phone ON patients (phone);
CREATE INDEX idx_patients_dob ON patients (date_of_birth);

-- Patient flags (allergies, VIP, outstanding balance, ...)
CREATE TABLE patient_flags (
  id         SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  flag_type  TEXT NOT NULL
               CHECK (flag_type IN ('allergy', 'vip', 'outstanding_balance', 'other')),
  label      TEXT NOT NULL,
  created_by INTEGER REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_patient_flags_patient ON patient_flags (patient_id);
