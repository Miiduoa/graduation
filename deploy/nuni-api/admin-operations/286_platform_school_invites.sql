-- 校方身分保留：對方還沒登入過 nuni 時，先把「學校管理員／學校職員」留給一個信箱。
-- 對方第一次用信箱驗證過的登入方式登入時才生效。這張表不建帳號、不寄信、不改既有資料表。
-- 稽核表的動作清單不動：誰保留、誰取消就記在這張表自己身上；生效那一刻沿用既有的「加人」紀錄。

CREATE TABLE platform_school_invites (
  id text PRIMARY KEY CHECK (id ~ '^psi_[0-9a-f-]{36}$'),
  tenant_id text NOT NULL REFERENCES tenants(id),
  -- 一律存小寫、去頭尾空白，比對登入信箱時不用再轉。
  email text NOT NULL CHECK (
    email = lower(btrim(email))
    AND position('@' in email) > 1
    AND length(email) BETWEEN 3 AND 200
  ),
  role_key text NOT NULL CHECK (role_key IN ('school_admin', 'school_staff')),
  -- pending 還在等；redeemed 對方登入後已生效；revoked 有人取消；expired 過了期限沒人登入。
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'redeemed', 'revoked', 'expired')),
  invited_via text NOT NULL CHECK (invited_via IN ('proxy', 'school_admin')),
  invited_by_platform_account_id text REFERENCES platform_accounts(id),
  invited_by_person_id text,
  invited_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  idempotency_actor_key text NOT NULL CHECK (length(btrim(idempotency_actor_key)) BETWEEN 1 AND 200),
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 100),
  closed_at timestamptz,
  closed_via text CHECK (closed_via IS NULL OR closed_via IN ('proxy', 'school_admin')),
  closed_by_platform_account_id text REFERENCES platform_accounts(id),
  closed_by_person_id text,
  redeemed_platform_account_id text REFERENCES platform_accounts(id),
  redeemed_person_id text,
  CHECK (expires_at > invited_at),
  CHECK (
    (invited_via = 'proxy' AND invited_by_platform_account_id IS NOT NULL)
    OR (invited_via = 'school_admin' AND invited_by_person_id IS NOT NULL)
  ),
  CHECK (
    (state = 'pending' AND closed_at IS NULL AND closed_via IS NULL
      AND redeemed_platform_account_id IS NULL AND redeemed_person_id IS NULL)
    OR (state = 'redeemed' AND closed_at IS NOT NULL AND closed_via IS NULL
      AND redeemed_platform_account_id IS NOT NULL AND redeemed_person_id IS NOT NULL)
    OR (state = 'revoked' AND closed_at IS NOT NULL AND closed_via IS NOT NULL
      AND redeemed_platform_account_id IS NULL AND redeemed_person_id IS NULL)
    OR (state = 'expired' AND closed_at IS NOT NULL AND closed_via IS NULL
      AND redeemed_platform_account_id IS NULL AND redeemed_person_id IS NULL)
  ),
  FOREIGN KEY (tenant_id, redeemed_person_id) REFERENCES people(tenant_id, id)
);

-- 同一所學校、同一個信箱，同時只會有一筆還在等。
CREATE UNIQUE INDEX platform_school_invites_pending_email_idx
  ON platform_school_invites (tenant_id, email)
  WHERE state = 'pending';

-- 同一個人用同一個重試識別碼重送，只會留下一筆。
CREATE UNIQUE INDEX platform_school_invites_idempotency_idx
  ON platform_school_invites (idempotency_actor_key, tenant_id, idempotency_key);

-- 每次登入都會用信箱查一次有沒有保留的身分。
CREATE INDEX platform_school_invites_email_pending_idx
  ON platform_school_invites (email)
  WHERE state = 'pending';

CREATE INDEX platform_school_invites_tenant_idx
  ON platform_school_invites (tenant_id, invited_at DESC, id DESC);
