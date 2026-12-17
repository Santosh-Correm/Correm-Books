-- Undo 20261217000000 control foundation. DESTRUCTIVE: removes every control
-- table. Only for development, or with written owner approval.
DROP TABLE IF EXISTS "organisation_deletions", "security_events", "signed_request_nonces",
  "used_assertions", "sso_states", "sessions", "memberships", "users", "organisations";
DROP FUNCTION IF EXISTS cb_set_updated_at();
DROP TYPE IF EXISTS "event_severity", "auth_method", "seat_status", "organisation_status";
