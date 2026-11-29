-- =============================================================
-- 105 — Net capacity: crew and weight on the boat's profile
--
-- ALREADY APPLIED to the hosted DB on 2026-11-29, under the number 103
-- (run twice — the second run set the 0–5 crew rule below). Renumbered to
-- 105 because teammates' 102/103 landed on main first. Idempotent.
--
-- Panel note 3: "profile of the bangka, consider the net capacity".
--
-- bangkas.capacity is EVERYONE THE BOAT CARRIES — the bangkero and the
-- crew included (decided 2026-11-29). Net capacity, the seats a passenger
-- can book, is:
--
--   seats = capacity − 1 (the bangkero, always aboard) − crew_count
--
-- computed in src/utils/seats.ts. Capacity 19 with 1 crew seats 17;
-- capacity 10 with 1 crew seats 8.
--
--   crew_count   — the bangkero's HELPERS, not counting the bangkero.
--                  0 = sails alone. Default 1, the usual single helper.
--   max_load_kg  — already in the 002 schema, never read or written by
--                  the app. Now the bangkero sets it and passengers see
--                  it. Only a range CHECK is added here.
--
-- Enforcement of seats: rentals cap the party in the app (rental form);
-- rides and island hops are capped in the database by 106, which switches
-- fits_booking and enforce_bangka_capacity_on_accept from capacity to
-- seats. Weight is not enforced anywhere — that needs a weight on every
-- passenger and parcel, a later migration.
--
-- Run manually in the SQL editor, after 104.
-- No demo reset.
-- =============================================================
ALTER TABLE bangkas ADD COLUMN IF NOT EXISTS crew_count INTEGER NOT NULL DEFAULT 1;

-- Mirrors MIN_CREW / MAX_CREW in src/utils/validation.ts. 0–5: helpers
-- only. (The first run of this file used 1–6, counting the bangkero inside
-- crew_count; re-running it replaces that constraint — every step here is
-- idempotent, and the existing values of 1 are valid under both.)
ALTER TABLE bangkas DROP CONSTRAINT IF EXISTS bangkas_crew_count_range;
ALTER TABLE bangkas ADD CONSTRAINT bangkas_crew_count_range
  CHECK (crew_count BETWEEN 0 AND 5);

-- NOT VALID: checks every new write without failing on whatever an old
-- row may hold — the column has existed since 002 with no constraint.
-- Mirrors MIN_LOAD_KG / MAX_LOAD_KG in src/utils/validation.ts.
ALTER TABLE bangkas DROP CONSTRAINT IF EXISTS bangkas_max_load_range;
ALTER TABLE bangkas ADD CONSTRAINT bangkas_max_load_range
  CHECK (max_load_kg IS NULL OR max_load_kg BETWEEN 100 AND 20000) NOT VALID;

NOTIFY pgrst, 'reload schema';
