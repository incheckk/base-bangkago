-- =============================================================
-- 107 — Bangkeros can add their own charter inclusions
--
-- 104 pinned `inclusions` to eight known keys so every boat lists its
-- gear in the same words. That covers the common items but not
-- "Lunch", "Island entrance fee" or "Photographer" — today the only
-- place for those is the free-text note, which has no icon.
--
-- This adds `custom_inclusions`, a JSONB array of
--   [{"label": "Lunch", "icon": "star"}, ...]
-- shown after the fixed checklist on every passenger screen. The
-- eight fixed keys stay untouched so existing data and the 104 CHECK
-- keep working.
--
-- Labels and icons are validated in src/config/rentalInclusions.ts
-- (2–40 characters, known icon, case-insensitive dedupe); the CHECK
-- here is the trust boundary and only enforces the shape and the
-- 6-item cap. The app reads custom_inclusions as [] before this has
-- run, and fixed-only saves still work; a save that includes custom
-- items needs this migration.
--
-- Run manually in the SQL editor, AFTER 106.
-- Idempotent: safe to re-run. No demo reset.
-- =============================================================

ALTER TABLE bangkas
  ADD COLUMN IF NOT EXISTS custom_inclusions JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE bangkas DROP CONSTRAINT IF EXISTS bangkas_custom_inclusions_shape;
ALTER TABLE bangkas ADD CONSTRAINT bangkas_custom_inclusions_shape
  CHECK (jsonb_typeof(custom_inclusions) = 'array' AND jsonb_array_length(custom_inclusions) <= 6);

NOTIFY pgrst, 'reload schema';
