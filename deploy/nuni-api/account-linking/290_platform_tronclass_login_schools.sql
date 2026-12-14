-- TronClass sign-in for listed schools beyond PU. Widens only the source issuer allowlist.
-- Every issuer is that school's TronClass origin (campus-login-schools.mjs). Subjects keep the
-- 288 shape, and the 288 one-TronClass-credential-per-account index is unchanged.
-- Existing PU rows already satisfy the new check, so ADD CONSTRAINT validates without data changes.
ALTER TABLE platform_account_credentials DROP CONSTRAINT platform_account_credentials_tronclass_source_check;
ALTER TABLE platform_account_credentials ADD CONSTRAINT platform_account_credentials_tronclass_source_check
  CHECK (CASE WHEN method <> 'tronclass' THEN true
    WHEN provider_subject ~ '^[1-9][0-9]{0,15}$' THEN
      provider_issuer IN (
        'https://tronclass.pu.edu.tw',
        'https://ilearn.thu.edu.tw',
        'https://elearn.nsysu.edu.tw',
        'https://eclass.yuntech.edu.tw',
        'https://tronclass.cyut.edu.tw',
        'https://tronclass.cgust.edu.tw',
        'https://ntut.tronclass.com',
        'https://ncut.tronclass.com'
      ) AND provider_subject::numeric <= 9007199254740991
    ELSE false END);
