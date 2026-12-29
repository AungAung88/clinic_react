-- Configurable price list (FR-4.2)
CREATE TABLE price_items (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  category    TEXT NOT NULL DEFAULT 'other'
                CHECK (category IN ('consultation', 'procedure', 'test', 'medicine', 'other')),
  unit_price  NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Invoices (FR-4.1, FR-4.3, FR-4.5)
CREATE TABLE invoices (
  id                  SERIAL PRIMARY KEY,
  invoice_number      TEXT UNIQUE,
  patient_id          INTEGER NOT NULL REFERENCES patients (id),
  visit_id            INTEGER REFERENCES visits (id),
  status              TEXT NOT NULL DEFAULT 'unpaid'
                        CHECK (status IN ('unpaid', 'partial', 'paid', 'void')),
  subtotal            NUMERIC(10,2) NOT NULL DEFAULT 0,
  total               NUMERIC(10,2) NOT NULL DEFAULT 0,
  paid_amount         NUMERIC(10,2) NOT NULL DEFAULT 0,
  insurance_claim_ref TEXT,
  notes               TEXT,
  version             INTEGER NOT NULL DEFAULT 1,
  created_by          INTEGER REFERENCES users (id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_invoices_patient ON invoices (patient_id, created_at DESC);
CREATE INDEX idx_invoices_visit ON invoices (visit_id);
CREATE INDEX idx_invoices_status ON invoices (status);

-- Itemized charges (FR-4.1, FR-4.2)
CREATE TABLE invoice_items (
  id          SERIAL PRIMARY KEY,
  invoice_id  INTEGER NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'other'
                CHECK (category IN ('consultation', 'procedure', 'test', 'medicine', 'other')),
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price  NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
  amount      NUMERIC(10,2) NOT NULL
);

CREATE INDEX idx_invoice_items_invoice ON invoice_items (invoice_id);

-- Payments: cash/card/insurance, partial payments allowed (FR-4.3)
CREATE TABLE payments (
  id         SERIAL PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  amount     NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  method     TEXT NOT NULL CHECK (method IN ('cash', 'card', 'insurance')),
  reference  TEXT,
  paid_at    DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by INTEGER REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payments_invoice ON payments (invoice_id);
