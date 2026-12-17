-- Undo 0001 tenant foundation (owner approval required outside development).
DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS outbox_events;
DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS org_identity;
DROP FUNCTION IF EXISTS cb_forbid_mutation();
DROP FUNCTION IF EXISTS cb_set_updated_at();
