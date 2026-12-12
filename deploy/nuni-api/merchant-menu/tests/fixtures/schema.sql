-- TEST FIXTURE ONLY: relevant exact DDL excerpts from Miiduoa/nuni-prod
-- Commit: 9de47b4b3492325e430562c37bcad552867162db
-- Not the complete upstream migration graph; see README and provenance.json.

-- Exact excerpt: apps/api/src/schema.sql
CREATE TABLE IF NOT EXISTS people (
  tenant_id text NOT NULL,
  id text NOT NULL,
  student_number text NOT NULL,
  display_name text NOT NULL,
  program text NOT NULL,
  curriculum_version text NOT NULL,
  study_year integer NOT NULL CHECK (study_year > 0),
  campus text NOT NULL,
  credential_status text NOT NULL CHECK (credential_status IN ('active', 'suspended', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, student_number)
);

-- Exact excerpt: apps/api/src/schema.sql
CREATE TABLE IF NOT EXISTS audit_events (
  tenant_id text NOT NULL,
  id text NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  outcome text NOT NULL,
  reason text,
  trace_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES people(tenant_id, id)
);

-- Exact excerpt: apps/api/src/schema.sql
CREATE TABLE IF NOT EXISTS idempotency_records (
  tenant_id text NOT NULL,
  operation text NOT NULL,
  key text NOT NULL,
  actor_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('started', 'completed')),
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (tenant_id, operation, key),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES people(tenant_id, id)
);

-- Exact excerpt: apps/api/src/migrations/130_multi_tenant_accounts.sql
CREATE TABLE tenants (
  id text PRIMARY KEY CHECK (id = lower(id) AND id ~ '^[a-z0-9][a-z0-9-]*[a-z0-9]$'),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
  -- 教育部大專校院名錄的學校代碼。手動建立的租戶（例如示範用的 campus-demo）沒有代碼，
  -- 所以可為空；有值時必須唯一，避免同一所學校被種進去兩次。
  moe_code text UNIQUE,
  -- 體系別與縣市，來自同一份名錄。純粹給畫面上的學校選單分組用。
  system_kind text,
  city text,
  -- provisioned = 名錄裡有、但還沒開放註冊（139 校的預設狀態）
  -- open        = 開放註冊
  -- suspended   = 暫停，既有帳號仍在但不接受新註冊
  --
  -- 預設是 provisioned 而不是 open，因為「名錄裡有這所學校」與「我們準備好服務這所學校」
  -- 是兩件事。一次種入 139 校卻讓它們全部立刻開放，等於在沒有任何營運準備的情況下
  -- 對 139 所學校開門。
  state text NOT NULL DEFAULT 'provisioned' CHECK (state IN ('provisioned','open','suspended')),
  directory_source text NOT NULL CHECK (directory_source IN ('moe-directory','manual')),
  -- 名錄的學年度（例如 '115'）。留著才知道這筆資料是哪一版名錄來的，
  -- 明年名錄更新時才分得出哪些是舊資料、哪些是人工加的。
  directory_year text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Exact excerpt: apps/api/src/migrations/146_platform_accounts.sql
CREATE TABLE platform_accounts (
  id text PRIMARY KEY CHECK (id ~ '^pa_[0-9a-f-]{36}$'),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'suspended', 'deleted')),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
  primary_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK ((state = 'deleted') = (deleted_at IS NOT NULL))
);

-- Exact excerpt: apps/api/src/migrations/003_registration_policy.sql
ALTER TABLE idempotency_records ADD COLUMN request_hash text;
UPDATE idempotency_records SET request_hash = 'legacy' WHERE request_hash IS NULL;
ALTER TABLE idempotency_records ALTER COLUMN request_hash SET NOT NULL;

-- Exact excerpt: apps/api/src/migrations/008_lms_production_hardening.sql
ALTER TABLE idempotency_records DROP CONSTRAINT idempotency_records_pkey;
ALTER TABLE idempotency_records
  ADD PRIMARY KEY (tenant_id, actor_id, operation, key);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_merchants (
  tenant_id text NOT NULL,
  id text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  status text NOT NULL CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_locations (
  tenant_id text NOT NULL,
  id text NOT NULL,
  merchant_id text NOT NULL,
  campus text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  currency text NOT NULL DEFAULT 'TWD' CHECK (length(currency) = 3 AND currency = upper(currency)),
  time_zone text NOT NULL DEFAULT 'Asia/Taipei',
  status text NOT NULL CHECK (status IN ('open', 'closed', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, merchant_id) REFERENCES food_merchants(tenant_id, id)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_staff_assignments (
  tenant_id text NOT NULL,
  staff_id text NOT NULL,
  location_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('kitchen', 'cashier', 'manager')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, staff_id, location_id, role),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES people(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_menu_versions (
  tenant_id text NOT NULL,
  id text NOT NULL,
  location_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  state text NOT NULL CHECK (state IN ('draft', 'published', 'retired')),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id),
  UNIQUE (tenant_id, location_id, version),
  CHECK (
    (state = 'draft' AND published_at IS NULL)
    OR (state IN ('published', 'retired') AND published_at IS NOT NULL)
  )
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_stock_items (
  tenant_id text NOT NULL,
  id text NOT NULL,
  location_id text NOT NULL,
  sku text NOT NULL,
  name text NOT NULL,
  on_hand integer NOT NULL CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= on_hand),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id),
  UNIQUE (tenant_id, location_id, sku)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_menu_items (
  tenant_id text NOT NULL,
  id text NOT NULL,
  menu_version_id text NOT NULL,
  stock_item_id text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  price_minor integer NOT NULL CHECK (price_minor >= 0),
  currency text NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  allergens text[] NOT NULL DEFAULT '{}',
  available boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, menu_version_id) REFERENCES food_menu_versions(tenant_id, id),
  FOREIGN KEY (tenant_id, stock_item_id) REFERENCES food_stock_items(tenant_id, id),
  UNIQUE (tenant_id, menu_version_id, id)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_quotes (
  tenant_id text NOT NULL,
  id text NOT NULL,
  person_id text NOT NULL,
  location_id text NOT NULL,
  menu_version_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('active', 'converted', 'expired', 'released')),
  subtotal_minor integer NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor integer NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor integer NOT NULL CHECK (total_minor >= 0 AND total_minor = subtotal_minor - discount_minor),
  currency text NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, menu_version_id) REFERENCES food_menu_versions(tenant_id, id),
  CHECK (expires_at > created_at)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_orders (
  tenant_id text NOT NULL,
  id text NOT NULL,
  person_id text NOT NULL,
  location_id text NOT NULL,
  quote_id text NOT NULL,
  state text NOT NULL CHECK (state IN (
    'awaiting_payment', 'pending_acceptance', 'accepted', 'preparing', 'ready', 'fulfilled',
    'cancellation_pending_refund', 'cancelled', 'rejection_pending_refund', 'rejected', 'expired'
  )),
  total_minor integer NOT NULL CHECK (total_minor >= 0),
  currency text NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  pickup_number text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES food_quotes(tenant_id, id),
  UNIQUE (tenant_id, quote_id),
  UNIQUE (tenant_id, location_id, pickup_number)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TABLE food_inventory_ledger (
  tenant_id text NOT NULL,
  id text NOT NULL,
  stock_item_id text NOT NULL,
  order_id text,
  actor_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reserve', 'release', 'consume', 'adjust')),
  on_hand_delta integer NOT NULL,
  reserved_delta integer NOT NULL,
  reason text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, stock_item_id) REFERENCES food_stock_items(tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES food_orders(tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES people(tenant_id, id)
);

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE UNIQUE INDEX food_one_published_menu_per_location
  ON food_menu_versions(tenant_id, location_id)
  WHERE state = 'published';

-- Exact excerpt: apps/api/src/migrations/005_staff_workflows.sql
CREATE OR REPLACE FUNCTION reject_history_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'history rows are append-only';
END;
$$ LANGUAGE plpgsql;

-- Exact excerpt: apps/api/src/migrations/010_food_ordering.sql
CREATE TRIGGER food_inventory_ledger_append_only
  BEFORE UPDATE OR DELETE ON food_inventory_ledger
  FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();

-- Exact excerpt: apps/api/src/migrations/072_staff_assignment_valid_until.sql
ALTER TABLE food_staff_assignments ADD COLUMN valid_until timestamptz;

-- Exact excerpt: apps/api/src/migrations/149_platform_public_food_social.sql
CREATE TABLE platform_tenant_personas (
  platform_account_id text NOT NULL REFERENCES platform_accounts(id),
  tenant_id text NOT NULL REFERENCES tenants(id),
  person_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform_account_id, tenant_id),
  UNIQUE (tenant_id, person_id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id)
);

-- Exact excerpt: apps/api/src/migrations/149_platform_public_food_social.sql
ALTER TABLE food_locations
  ADD COLUMN public_access boolean NOT NULL DEFAULT false;

-- Exact excerpt: apps/api/src/migrations/151_food_merchant_onboarding.sql
CREATE TABLE food_merchant_applications (
  tenant_id text NOT NULL REFERENCES tenants(id),
  id text NOT NULL,
  platform_account_id text NOT NULL REFERENCES platform_accounts(id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 100),
  business_kind text NOT NULL CHECK (business_kind IN ('company','sole-proprietor','campus-stall','other')),
  legal_name text NOT NULL CHECK (length(btrim(legal_name)) BETWEEN 1 AND 200),
  brand_name text NOT NULL CHECK (length(btrim(brand_name)) BETWEEN 1 AND 200),
  business_registration_number text,
  food_business_registration_number text,
  contact_name text NOT NULL CHECK (length(btrim(contact_name)) BETWEEN 1 AND 120),
  contact_email text NOT NULL CHECK (length(btrim(contact_email)) BETWEEN 3 AND 254),
  contact_phone text NOT NULL CHECK (length(btrim(contact_phone)) BETWEEN 6 AND 30),
  location_name text NOT NULL CHECK (length(btrim(location_name)) BETWEEN 1 AND 200),
  operating_address text NOT NULL CHECK (length(btrim(operating_address)) BETWEEN 3 AND 300),
  campus_label text NOT NULL CHECK (length(btrim(campus_label)) BETWEEN 1 AND 120),
  service_modes text[] NOT NULL,
  state text NOT NULL CHECK (state IN ('submitted','under-review','needs-information','approved','rejected','withdrawn')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  business_registry_check text NOT NULL DEFAULT 'pending'
    CHECK (business_registry_check IN ('pending','matched','not-applicable')),
  food_registry_check text NOT NULL DEFAULT 'pending'
    CHECK (food_registry_check IN ('pending','matched','not-applicable')),
  reviewer_id text,
  reason_code text,
  reviewer_note text NOT NULL DEFAULT '',
  merchant_id text,
  location_id text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, platform_account_id, idempotency_key),
  FOREIGN KEY (tenant_id, reviewer_id) REFERENCES people(tenant_id, id),
  FOREIGN KEY (tenant_id, merchant_id) REFERENCES food_merchants(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id),
  CHECK (service_modes <@ ARRAY['pickup','dine-in','delivery']::text[] AND cardinality(service_modes) > 0),
  CHECK (business_registration_number IS NULL OR length(btrim(business_registration_number)) BETWEEN 3 AND 40),
  CHECK (food_business_registration_number IS NULL OR length(btrim(food_business_registration_number)) BETWEEN 3 AND 60),
  CHECK ((merchant_id IS NULL AND location_id IS NULL) OR (merchant_id IS NOT NULL AND location_id IS NOT NULL))
);

-- Exact excerpt: apps/api/src/migrations/153_food_merchant_onboarding_integrity.sql
ALTER TABLE food_merchant_applications
  ADD CONSTRAINT food_merchant_applications_approval_resources_check
  CHECK (
    (state = 'approved' AND merchant_id IS NOT NULL AND location_id IS NOT NULL)
    OR (state <> 'approved' AND merchant_id IS NULL AND location_id IS NULL)
  );

-- Exact excerpt: apps/api/src/migrations/154_food_merchant_location_readiness.sql
CREATE TABLE food_merchant_location_readiness (
  tenant_id text NOT NULL,
  location_id text NOT NULL,
  application_id text NOT NULL,
  service_modes text[] NOT NULL,
  payment_mode text NOT NULL DEFAULT 'counter-only'
    CHECK (payment_mode IN ('counter-only','online-and-counter')),
  payment_capability_state text NOT NULL DEFAULT 'not-requested'
    CHECK (payment_capability_state IN ('not-requested','pending','active','restricted')),
  manager_confirmed_at timestamptz,
  terms_version text,
  activated_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, location_id),
  UNIQUE (tenant_id, application_id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES food_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES food_merchant_applications(tenant_id, id),
  CHECK (
    service_modes <@ ARRAY['pickup','dine-in','delivery']::text[]
    AND cardinality(service_modes) > 0
  ),
  CHECK (
    (manager_confirmed_at IS NULL AND terms_version IS NULL)
    OR (manager_confirmed_at IS NOT NULL AND length(btrim(terms_version)) BETWEEN 1 AND 40)
  ),
  CHECK (activated_at IS NULL OR manager_confirmed_at IS NOT NULL)
);

-- Exact excerpt: apps/api/src/migrations/219_audit_outcome_vocabulary.sql
ALTER TABLE audit_events
  ADD CONSTRAINT audit_events_outcome_vocabulary
    CHECK (outcome IN ('success', 'rejected', 'failure'));
