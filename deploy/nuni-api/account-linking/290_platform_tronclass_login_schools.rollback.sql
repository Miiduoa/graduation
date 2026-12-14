-- Restores the 288 PU-only check. Fails, and changes nothing, while any credential from
-- another school exists: those accounts must be handled first. Never delete them here.
ALTER TABLE platform_account_credentials DROP CONSTRAINT platform_account_credentials_tronclass_source_check;
ALTER TABLE platform_account_credentials ADD CONSTRAINT platform_account_credentials_tronclass_source_check
  CHECK (CASE WHEN method <> 'tronclass' THEN true
    WHEN provider_subject ~ '^[1-9][0-9]{0,15}$' THEN
      provider_issuer = 'https://tronclass.pu.edu.tw' AND provider_subject::numeric <= 9007199254740991
    ELSE false END);
