-- Add the explicitly opted-in TronClass homework submission grant without
-- changing existing choices. Migrations 283 and 287 and their checksums stay unchanged.
ALTER TABLE platform_assistant_permissions
  ADD COLUMN submit_tronclass_homework boolean NOT NULL DEFAULT false;
