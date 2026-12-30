-- Delivery remains an integration stub. Times use the clinic's wall clock.
CREATE TABLE appointment_reminders (
  appointment_id INTEGER PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
  scheduled_for TIMESTAMP NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'cancelled'))
);
INSERT INTO appointment_reminders (appointment_id, scheduled_for, state)
SELECT id, appointment_date + start_time - interval '24 hours',
       CASE WHEN status = 'scheduled' THEN 'pending' ELSE 'cancelled' END
FROM appointments;

CREATE FUNCTION sync_appointment_reminder() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO appointment_reminders (appointment_id, scheduled_for, state)
  VALUES (NEW.id, NEW.appointment_date + NEW.start_time - interval '24 hours',
          CASE WHEN NEW.status = 'scheduled' THEN 'pending' ELSE 'cancelled' END)
  ON CONFLICT (appointment_id) DO UPDATE
    SET scheduled_for = EXCLUDED.scheduled_for, state = EXCLUDED.state;
  RETURN NEW;
END;
$$;
CREATE TRIGGER appointment_reminder_sync
AFTER INSERT OR UPDATE OF appointment_date, start_time, status ON appointments
FOR EACH ROW EXECUTE FUNCTION sync_appointment_reminder();
