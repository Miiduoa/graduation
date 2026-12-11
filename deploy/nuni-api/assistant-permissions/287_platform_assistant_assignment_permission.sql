-- Add the explicitly opted-in assignment action without changing existing choices.
-- Migration 283 and its checksum remain unchanged.
ALTER TABLE platform_assistant_permissions
  ADD COLUMN submit_assignment boolean NOT NULL DEFAULT false;
