-- Database-level change records are committed with the underlying mutation.
-- Application audit events additionally identify the acting user.
CREATE FUNCTION log_record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record_id text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    record_id := to_jsonb(OLD)->>'id';
  ELSE
    record_id := to_jsonb(NEW)->>'id';
  END IF;
  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES ('db_' || lower(TG_OP), TG_TABLE_NAME, record_id, '{}'::jsonb);
  RETURN NULL;
END;
$$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','patients','patient_flags','appointments',
    'doctor_schedules','schedule_blocks','visits','prescriptions','test_orders',
    'price_items','invoices','invoice_items','payments','clinic_settings'] LOOP
    EXECUTE format('CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION log_record_change()', t);
  END LOOP;
END;
$$;
