-- 0001 tenant foundation (runs in every organisation database)
-- org_identity pins the database to exactly one organisation: every business
-- table references it, so rows for any other organisation cannot be stored.

CREATE FUNCTION cb_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Raised for writes to append-only tables. SQLSTATE CB001 is mapped by the API.
CREATE FUNCTION cb_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on table % is not allowed (append-only)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'CB001';
END;
$$;

CREATE TABLE org_identity (
  organisation_id  BIGINT PRIMARY KEY CHECK (organisation_id > 0),
  platform_org_id  TEXT NOT NULL CHECK (platform_org_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  singleton        BOOLEAN NOT NULL DEFAULT TRUE UNIQUE CHECK (singleton),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER org_identity_immutable BEFORE UPDATE OR DELETE ON org_identity
  FOR EACH ROW EXECUTE FUNCTION cb_forbid_mutation();
CREATE TRIGGER org_identity_no_truncate BEFORE TRUNCATE ON org_identity
  FOR EACH STATEMENT EXECUTE FUNCTION cb_forbid_mutation();

CREATE TABLE audit_log (
  id               BIGSERIAL PRIMARY KEY,
  organisation_id  BIGINT NOT NULL REFERENCES org_identity (organisation_id),
  occurred_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type       TEXT NOT NULL CHECK (actor_type IN ('user', 'system', 'platform')),
  actor_user_id    TEXT,
  actor_name       TEXT,
  action           TEXT NOT NULL CHECK (char_length(action) BETWEEN 1 AND 100),
  entity_type      TEXT NOT NULL CHECK (char_length(entity_type) BETWEEN 1 AND 100),
  entity_id        TEXT,
  request_id       TEXT,
  ip               TEXT,
  changes          JSONB,
  metadata         JSONB
);
CREATE INDEX audit_log_entity_idx ON audit_log (organisation_id, entity_type, entity_id);
CREATE INDEX audit_log_occurred_idx ON audit_log (organisation_id, occurred_at);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION cb_forbid_mutation();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION cb_forbid_mutation();

CREATE TABLE outbox_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  BIGINT NOT NULL REFERENCES org_identity (organisation_id),
  event_type       TEXT NOT NULL,
  aggregate_type   TEXT NOT NULL,
  aggregate_id     TEXT NOT NULL,
  payload          JSONB NOT NULL,
  occurred_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  available_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error       TEXT,
  processed_at     TIMESTAMPTZ
);
CREATE INDEX outbox_events_pending_idx ON outbox_events (available_at) WHERE processed_at IS NULL;
CREATE INDEX outbox_events_aggregate_idx ON outbox_events (organisation_id, aggregate_type, aggregate_id);

CREATE TABLE idempotency_keys (
  organisation_id  BIGINT NOT NULL REFERENCES org_identity (organisation_id),
  idem_key         TEXT NOT NULL CHECK (idem_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  user_id          TEXT NOT NULL,
  operation        TEXT NOT NULL,
  request_hash     TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  response_status  INTEGER NOT NULL,
  response_body    JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  CONSTRAINT idempotency_keys_pkey PRIMARY KEY (organisation_id, idem_key)
);
CREATE INDEX idempotency_keys_expiry_idx ON idempotency_keys (expires_at);
