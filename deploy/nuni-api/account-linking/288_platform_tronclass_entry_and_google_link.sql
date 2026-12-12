-- Isolated candidate only. Reuses the existing platform identity and session stores.
-- Never apply without a numbered host migration, runtime ACL and rollback review.
ALTER TABLE platform_account_credentials DROP CONSTRAINT platform_account_credentials_method_check;
ALTER TABLE platform_account_credentials ADD CONSTRAINT platform_account_credentials_method_check
  CHECK (method IN ('google', 'apple', 'qa', 'password', 'tronclass'));
ALTER TABLE platform_account_credentials ADD CONSTRAINT platform_account_credentials_tronclass_source_check
  CHECK (CASE WHEN method <> 'tronclass' THEN true
    WHEN provider_subject ~ '^[1-9][0-9]{0,15}$' THEN
      provider_issuer = 'https://tronclass.pu.edu.tw' AND provider_subject::numeric <= 9007199254740991
    ELSE false END);

-- One canonical PU source credential per platform account, including revoked history.
-- A conflicting legacy dataset must fail migration; never choose a winner or delete data.
CREATE UNIQUE INDEX platform_account_credentials_one_tronclass_owner_idx
  ON platform_account_credentials(platform_account_id) WHERE method = 'tronclass';

CREATE TABLE platform_campus_login_transactions (
  token_sha256 text PRIMARY KEY CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  nonce_sha256 text NOT NULL CHECK (nonce_sha256 ~ '^[a-f0-9]{64}$'),
  platform_account_id text REFERENCES platform_accounts(id),
  credential_id text,
  session_sha256 text REFERENCES platform_account_sessions(token_sha256) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  consumed_at timestamptz CHECK (consumed_at IS NULL OR consumed_at >= created_at),
  created_session_sha256 text UNIQUE REFERENCES platform_account_sessions(token_sha256) ON DELETE SET NULL,
  delivered_at timestamptz,
  FOREIGN KEY (credential_id, platform_account_id) REFERENCES platform_account_credentials(id, platform_account_id),
  CHECK ((platform_account_id IS NULL AND credential_id IS NULL AND session_sha256 IS NULL)
    OR (platform_account_id IS NOT NULL AND credential_id IS NOT NULL AND session_sha256 IS NOT NULL)),
  CHECK (created_session_sha256 IS NULL OR (platform_account_id IS NULL AND consumed_at IS NOT NULL)),
  CHECK (delivered_at IS NULL OR (platform_account_id IS NULL AND consumed_at IS NOT NULL AND delivered_at >= consumed_at))
);
CREATE INDEX platform_campus_login_transactions_expiry_idx
  ON platform_campus_login_transactions(expires_at) WHERE consumed_at IS NULL;
-- Cleanup covers consumed/delivered receipts too, after the fixed recovery window.
CREATE INDEX platform_campus_login_transactions_retention_idx
  ON platform_campus_login_transactions(expires_at, token_sha256);
CREATE UNIQUE INDEX platform_campus_login_transactions_actor_idx
  ON platform_campus_login_transactions(platform_account_id) WHERE platform_account_id IS NOT NULL AND consumed_at IS NULL;
REVOKE ALL ON TABLE platform_campus_login_transactions FROM PUBLIC;
-- No runtime grants, membership writes, Firebase mapping or migration of owned data.

-- Isolated candidate: not an approved migration; not included in any active builder.
-- Reuse existing 146 platform account / credential / session rows. Do not add a second identity registry.
CREATE TABLE platform_google_link_transactions (
  token_sha256 text PRIMARY KEY CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  platform_account_id text NOT NULL UNIQUE REFERENCES platform_accounts(id),
  credential_id text NOT NULL,
  session_sha256 text NOT NULL REFERENCES platform_account_sessions(token_sha256) ON DELETE CASCADE,
  nonce_sha256 text NOT NULL CHECK (nonce_sha256 ~ '^[a-f0-9]{64}$'),
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  consumed_at timestamptz CHECK (consumed_at IS NULL OR consumed_at >= created_at),
  FOREIGN KEY (credential_id,platform_account_id) REFERENCES platform_account_credentials(id,platform_account_id)
);
REVOKE ALL ON TABLE platform_google_link_transactions FROM PUBLIC;
-- No grants here. Runtime inventory and migration runner must be independently reviewed.
-- Pending rows are replaced under an account lock; session deletion cascades.
-- Before rollout, add bounded expiry maintenance, index review, and controlled retention validation.
