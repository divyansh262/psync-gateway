-- Add per-device punch mode and debounce configuration for accurate check-in/out resolution.
ALTER TABLE devices
  ADD COLUMN IF NOT EXISTS punch_mode TEXT NOT NULL DEFAULT 'toggle'
    CHECK (punch_mode IN ('toggle','in_only','out_only','device_state')),
  ADD COLUMN IF NOT EXISTS debounce_seconds INTEGER NOT NULL DEFAULT 120;
