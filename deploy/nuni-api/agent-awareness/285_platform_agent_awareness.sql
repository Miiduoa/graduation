-- Additive candidate. The existing nuni-api migration runner owns the transaction
-- and checksum registration. This file does not grant privileges or start a worker.
CREATE TABLE platform_agent_awareness_scopes (
  platform_account_id text NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  school_id text NOT NULL CHECK (school_id ~ '^[a-z0-9][a-z0-9-]{0,79}$' AND school_id <> 'personal'),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  preferences jsonb NOT NULL CHECK (jsonb_typeof(preferences) = 'object' AND octet_length(preferences::text) <= 8192),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array' AND jsonb_array_length(sources) <= 16),
  observations jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(observations) = 'array' AND octet_length(observations::text) <= 1048576),
  last_checked_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  last_error text CHECK (last_error IS NULL OR last_error ~ '^[A-Z0-9_]{1,80}$'),
  sweep_token text CHECK (sweep_token IS NULL OR sweep_token ~ '^[a-f0-9]{64}$'),
  sweep_lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform_account_id, school_id),
  CHECK ((sweep_token IS NULL) = (sweep_lease_until IS NULL))
);
CREATE INDEX platform_agent_awareness_due ON platform_agent_awareness_scopes (next_check_at, platform_account_id, school_id)
  WHERE preferences->>'enabled' = 'true';

CREATE TABLE platform_agent_memories (
  platform_account_id text NOT NULL,
  school_id text NOT NULL,
  id text NOT NULL CHECK (length(id) <= 300 AND id ~ '^[A-Za-z0-9][A-Za-z0-9:._~-]*$'),
  kind text NOT NULL CHECK (kind IN ('preference', 'goal', 'note')),
  text_content text NOT NULL CHECK (length(text_content) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  PRIMARY KEY (platform_account_id, school_id, id),
  FOREIGN KEY (platform_account_id, school_id) REFERENCES platform_agent_awareness_scopes(platform_account_id, school_id) ON DELETE CASCADE,
  CHECK (expires_at IS NULL OR expires_at > created_at)
);

CREATE TABLE platform_agent_attention_outbox (
  id text PRIMARY KEY CHECK (id ~ '^att_[a-f0-9-]{36}$'),
  platform_account_id text NOT NULL,
  school_id text NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  dedupe_key text NOT NULL CHECK (dedupe_key ~ '^[a-f0-9]{64}$'),
  item jsonb NOT NULL CHECK (jsonb_typeof(item) = 'object' AND octet_length(item::text) <= 32768),
  state text NOT NULL CHECK (state IN ('queued', 'delivered', 'read', 'dismissed', 'expired', 'revoked')),
  deliver_at timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  notification_id text,
  notification_tenant_id text,
  notification_person_id text,
  delivery_attempts integer NOT NULL DEFAULT 0 CHECK (delivery_attempts >= 0),
  last_error text CHECK (last_error IS NULL OR last_error ~ '^[A-Z0-9_]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_account_id, school_id, dedupe_key),
  UNIQUE (notification_tenant_id, notification_id),
  FOREIGN KEY (platform_account_id, school_id) REFERENCES platform_agent_awareness_scopes(platform_account_id, school_id) ON DELETE CASCADE,
  CHECK (valid_until > created_at),
  CHECK ((notification_id IS NULL) = (notification_tenant_id IS NULL)),
  CHECK ((notification_id IS NULL) = (notification_person_id IS NULL))
);
CREATE INDEX platform_agent_attention_due ON platform_agent_attention_outbox (deliver_at, id) WHERE state = 'queued';
REVOKE ALL ON TABLE platform_agent_awareness_scopes, platform_agent_memories, platform_agent_attention_outbox FROM PUBLIC;

-- All application writes lock the account first. Pausing/suspending increments
-- generation and clears leases, so an older worker can never recreate state.
-- On closure delete content in the account transaction; no session is retained.
CREATE FUNCTION dispose_unavailable_account_agent_awareness() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.state IN ('deleted', 'closed') AND NEW.state IS DISTINCT FROM OLD.state THEN
    EXECUTE format('DELETE FROM %I.platform_agent_awareness_scopes WHERE platform_account_id = $1', TG_TABLE_SCHEMA) USING NEW.id;
  ELSIF NEW.state <> 'active' AND NEW.state IS DISTINCT FROM OLD.state THEN
    EXECUTE format('UPDATE %I.platform_agent_awareness_scopes SET generation=generation+1, sweep_token=NULL, sweep_lease_until=NULL, last_error=''ACCOUNT_UNAVAILABLE'', updated_at=now() WHERE platform_account_id=$1', TG_TABLE_SCHEMA) USING NEW.id;
    EXECUTE format('UPDATE %I.platform_agent_attention_outbox SET state=''revoked'', updated_at=now() WHERE platform_account_id=$1 AND state=''queued''', TG_TABLE_SCHEMA) USING NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER unavailable_account_agent_awareness AFTER UPDATE OF state ON platform_accounts
  FOR EACH ROW EXECUTE FUNCTION dispose_unavailable_account_agent_awareness();
