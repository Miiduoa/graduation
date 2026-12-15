-- 平台營運的帳號操作：查帳號、停用／恢復整個帳號、新增／移除平台管理員。
-- 這五件事都要留稽核，所以 platform_ops_audit.action 的允許清單要多五個值。
-- 只換這一條 CHECK：不建表、不改資料、不給權限，也沒有交易控制（runner 本來就包在交易裡）。
--
-- 允許清單從 267 開始，272 換成現在的 19 個。正式資料庫可能跟這棵樹不一樣
-- （例如有人手動改過、或另一支 migration 先動了它），直接 DROP 再 ADD 會把那些差異
-- 安靜地蓋掉。所以先核對：這條 CHECK 的完整定義必須和 272 寫下的一模一樣，
-- 而且 action 欄位上沒有別的 CHECK。對不上就整支停下來，什麼都不改，交給人看。
--
-- 比對時把伺服器自己輸出的定義拆開：形狀必須正好是「action = ANY (ARRAY[...])」，
-- 清單裡的值（排序後）必須正好是 272 的 19 個，多一個、少一個、重複或多了別的條件都會停下來。
-- 不建暫存表，所以 migration 角色不需要 TEMP 權限。

DO $platform_ops_audit_291_guard$
DECLARE
  expected text[] := ARRAY[
    'school-approve',
    'school-reject',
    'school-open',
    'school-suspend',
    'school-edit',
    'school-modules',
    'bind-first-teacher',
    'bind-school-person',
    'change-school-person-role',
    'suspend-school-person',
    'revoke-school-person',
    'restore-school-person',
    'merchant-interest-approve',
    'merchant-interest-reject',
    'merchant-application-approve',
    'merchant-application-reject',
    'merchant-mode',
    'merchant-publish',
    'merchant-unpublish'
  ];
  actual_def text;
  actual text[];
  action_attnum smallint;
  other_checks text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO actual_def
    FROM pg_constraint
   WHERE conrelid = 'platform_ops_audit'::regclass
     AND conname = 'platform_ops_audit_action_check'
     AND contype = 'c';

  IF actual_def IS NULL THEN
    RAISE EXCEPTION '291_platform_ops_audit_account_actions 中止：platform_ops_audit 上找不到 platform_ops_audit_action_check。這個資料庫和 272 之後的樣子不同，什麼都沒有改，請先人工核對。';
  END IF;

  IF actual_def !~ '^CHECK \(\(action = ANY \(ARRAY\[''[a-z-]+''::text(, ''[a-z-]+''::text)*\]\)\)\)$' THEN
    RAISE EXCEPTION E'291_platform_ops_audit_account_actions 中止：platform_ops_audit_action_check 不是單純的動作清單，什麼都沒有改，請先人工核對。\n  實際：%',
      actual_def;
  END IF;

  SELECT array_agg(m[1] ORDER BY m[1]) INTO actual
    FROM regexp_matches(actual_def, '''([a-z-]+)''::text', 'g') AS m;

  IF actual IS DISTINCT FROM (SELECT array_agg(v ORDER BY v) FROM unnest(expected) AS v) THEN
    RAISE EXCEPTION E'291_platform_ops_audit_account_actions 中止：platform_ops_audit_action_check 和 272 寫下的 19 個動作不一致，什麼都沒有改，請先人工核對。\n  預期：%\n  實際：%',
      expected, actual_def;
  END IF;

  SELECT attnum INTO action_attnum
    FROM pg_attribute
   WHERE attrelid = 'platform_ops_audit'::regclass
     AND attname = 'action'
     AND NOT attisdropped;

  SELECT string_agg(conname, ', ' ORDER BY conname) INTO other_checks
    FROM pg_constraint
   WHERE conrelid = 'platform_ops_audit'::regclass
     AND contype = 'c'
     AND conname <> 'platform_ops_audit_action_check'
     AND action_attnum = ANY (conkey);

  IF other_checks IS NOT NULL THEN
    RAISE EXCEPTION '291_platform_ops_audit_account_actions 中止：action 欄位上還有其他 CHECK（%），只換 platform_ops_audit_action_check 新動作仍然寫不進去。什麼都沒有改，請先人工核對。',
      other_checks;
  END IF;
END $platform_ops_audit_291_guard$;

ALTER TABLE platform_ops_audit DROP CONSTRAINT platform_ops_audit_action_check;
ALTER TABLE platform_ops_audit ADD CONSTRAINT platform_ops_audit_action_check
  CHECK (action IN (
    'school-approve',
    'school-reject',
    'school-open',
    'school-suspend',
    'school-edit',
    'school-modules',
    'bind-first-teacher',
    'bind-school-person',
    'change-school-person-role',
    'suspend-school-person',
    'revoke-school-person',
    'restore-school-person',
    'merchant-interest-approve',
    'merchant-interest-reject',
    'merchant-application-approve',
    'merchant-application-reject',
    'merchant-mode',
    'merchant-publish',
    'merchant-unpublish',
    -- 291：平台營運的帳號操作。查帳號只記查的方式（email 或 id），不記查了什麼。
    'account-lookup',
    'account-suspend',
    'account-reinstate',
    'operator-grant',
    'operator-revoke'
  ));
