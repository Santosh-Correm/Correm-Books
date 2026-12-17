-- Undo 20261217000000 tenant foundation. DESTRUCTIVE: removes every table of
-- the organisation database. Only for development, or with written owner approval.
DROP TABLE IF EXISTS "idempotency_keys", "processed_events", "outbox_events", "audit_log", "org_identity";
DROP FUNCTION IF EXISTS cb_forbid_mutation();
DROP FUNCTION IF EXISTS cb_set_updated_at();
DROP TYPE IF EXISTS "outbox_status", "actor_type";
