-- Undo 0001 control foundation (removes all control tables; owner approval required outside development).
DROP TABLE IF EXISTS organisation_deletions;
DROP TABLE IF EXISTS security_events;
DROP TABLE IF EXISTS signed_request_nonces;
DROP TABLE IF EXISTS used_assertions;
DROP TABLE IF EXISTS sso_states;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS memberships;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS organisations;
DROP FUNCTION IF EXISTS cb_set_updated_at();
