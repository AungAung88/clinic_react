ALTER TABLE patients ADD COLUMN father_name TEXT;
ALTER TABLE patients ADD COLUMN book_number TEXT;
CREATE UNIQUE INDEX idx_patients_book_number ON patients (lower(book_number))
  WHERE book_number IS NOT NULL AND book_number <> '';
