-- Make audit_event append-only.
--
-- Any UPDATE or DELETE on audit_event raises an error, whoever runs it.
-- This is what test P0-T11 checks. The only way to remove rows is to drop the
-- trigger first, which is itself visible in the migration history.

CREATE OR REPLACE FUNCTION audit_event_block_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_event is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_event_no_update_or_delete
  BEFORE UPDATE OR DELETE ON audit_event
  FOR EACH ROW EXECUTE FUNCTION audit_event_block_changes();
--> statement-breakpoint
-- TRUNCATE skips row triggers, so block it with a statement-level trigger too.
CREATE TRIGGER audit_event_no_truncate
  BEFORE TRUNCATE ON audit_event
  FOR EACH STATEMENT EXECUTE FUNCTION audit_event_block_changes();
