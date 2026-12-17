-- 0001 control foundation
-- Organisation registry (maps platform organisation ids to tenant databases),
-- platform identity map, server-side sessions, SSO/signed-request replay
-- protection, security events and organisation-deletion records.
-- The control database never stores business data.

CREATE FUNCTION cb_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TABLE organisations (
  id               BIGSERIAL PRIMARY KEY,
  platform_org_id  TEXT NOT NULL UNIQUE CHECK (platform_org_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name             TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 300),
  status           TEXT NOT NULL CHECK (status IN ('provisioning', 'active', 'deleting', 'deleted')),
  db_name          TEXT UNIQUE CHECK (db_name ~ '^[a-z][a-z0-9_]{1,62}$'),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  provisioned_at   TIMESTAMPTZ,
  deleted_at       TIMESTAMPTZ,
  CHECK (status <> 'deleted' OR deleted_at IS NOT NULL)
);
CREATE TRIGGER organisations_updated_at BEFORE UPDATE ON organisations
  FOR EACH ROW EXECUTE FUNCTION cb_set_updated_at();

CREATE TABLE users (
  id                BIGSERIAL PRIMARY KEY,
  platform_user_id  TEXT NOT NULL UNIQUE CHECK (char_length(platform_user_id) BETWEEN 1 AND 128),
  email             TEXT NOT NULL CHECK (char_length(email) BETWEEN 3 AND 320),
  display_name      TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 200),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at     TIMESTAMPTZ
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION cb_set_updated_at();

CREATE TABLE memberships (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  organisation_id  BIGINT NOT NULL REFERENCES organisations (id) ON DELETE CASCADE,
  suite_role       TEXT NOT NULL CHECK (char_length(suite_role) BETWEEN 1 AND 64),
  seat_status      TEXT NOT NULL CHECK (seat_status IN ('active', 'none')),
  checked_at       TIMESTAMPTZ NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT memberships_user_org_key UNIQUE (user_id, organisation_id)
);
CREATE INDEX memberships_org_idx ON memberships (organisation_id);
CREATE TRIGGER memberships_updated_at BEFORE UPDATE ON memberships
  FOR EACH ROW EXECUTE FUNCTION cb_set_updated_at();

CREATE TABLE sessions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash           TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id              BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  organisation_id      BIGINT NOT NULL REFERENCES organisations (id) ON DELETE CASCADE,
  auth_method          TEXT NOT NULL CHECK (auth_method IN ('sso', 'dev')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  idle_expires_at      TIMESTAMPTZ NOT NULL,
  absolute_expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at           TIMESTAMPTZ,
  revoke_reason        TEXT,
  ip                   TEXT,
  user_agent           TEXT CHECK (user_agent IS NULL OR char_length(user_agent) <= 512),
  CHECK (idle_expires_at <= absolute_expires_at)
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_org_idx ON sessions (organisation_id);
CREATE INDEX sessions_expiry_idx ON sessions (absolute_expires_at);

CREATE TABLE sso_states (
  state_hash   TEXT PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  nonce        TEXT NOT NULL,
  return_to    TEXT NOT NULL CHECK (return_to LIKE '/%' AND return_to NOT LIKE '//%'),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ
);
CREATE INDEX sso_states_expiry_idx ON sso_states (expires_at);

CREATE TABLE used_assertions (
  jti         TEXT PRIMARY KEY CHECK (char_length(jti) BETWEEN 8 AND 200),
  issuer      TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX used_assertions_expiry_idx ON used_assertions (expires_at);

CREATE TABLE signed_request_nonces (
  nonce       TEXT PRIMARY KEY CHECK (char_length(nonce) BETWEEN 16 AND 128),
  app_id      TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX signed_request_nonces_expiry_idx ON signed_request_nonces (expires_at);

CREATE TABLE security_events (
  id               BIGSERIAL PRIMARY KEY,
  occurred_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  event_type       TEXT NOT NULL,
  severity         TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  organisation_id  BIGINT,
  user_id          BIGINT,
  ip               TEXT,
  request_id       TEXT,
  details          JSONB
);
CREATE INDEX security_events_occurred_idx ON security_events (occurred_at);
CREATE INDEX security_events_org_idx ON security_events (organisation_id);

CREATE TABLE organisation_deletions (
  id               BIGSERIAL PRIMARY KEY,
  organisation_id  BIGINT NOT NULL,
  platform_org_id  TEXT NOT NULL,
  requested_by     TEXT NOT NULL,
  requested_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,
  summary          JSONB
);
