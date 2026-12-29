-- Doctor working hours (FR-2.3): weekday 0 = Sunday .. 6 = Saturday
CREATE TABLE doctor_schedules (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  weekday      INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time   TIME NOT NULL,
  end_time     TIME NOT NULL,
  slot_minutes INTEGER NOT NULL DEFAULT 20,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, weekday),
  CHECK (start_time < end_time)
);

-- Holidays / time-off blocks (FR-2.3); NULL times mean the whole day
CREATE TABLE schedule_blocks (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  block_date DATE NOT NULL,
  start_time TIME,
  end_time   TIME,
  reason     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (start_time IS NULL OR end_time IS NULL OR start_time < end_time)
);

CREATE INDEX idx_blocks_user_date ON schedule_blocks (user_id, block_date);

-- Appointments (FR-2.1, FR-2.5, FR-2.6)
-- Times are clinic wall-clock values (single-clinic deployment).
CREATE TABLE appointments (
  id              SERIAL PRIMARY KEY,
  patient_id      INTEGER NOT NULL REFERENCES patients (id),
  doctor_id       INTEGER NOT NULL REFERENCES users (id),
  appointment_date DATE NOT NULL,
  start_time      TIME NOT NULL,
  end_time        TIME NOT NULL,
  reason          TEXT,
  status          TEXT NOT NULL DEFAULT 'scheduled'
                    CHECK (status IN ('scheduled', 'checked_in', 'in_consultation',
                                      'completed', 'cancelled', 'no_show')),
  is_walk_in      BOOLEAN NOT NULL DEFAULT FALSE,
  version         INTEGER NOT NULL DEFAULT 1,
  created_by      INTEGER REFERENCES users (id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (start_time < end_time)
);

CREATE INDEX idx_appt_doctor_date ON appointments (doctor_id, appointment_date);
CREATE INDEX idx_appt_date ON appointments (appointment_date);
CREATE INDEX idx_appt_patient ON appointments (patient_id);
