-- =============================================================
-- 104 — What a charter includes
--
-- ALREADY APPLIED to the hosted DB on 2026-11-28, under the number 102.
-- Renumbered to 104 because teammates' 102_user_sex / 103_advance_payment
-- _policy landed on main first. Every statement is idempotent, so running
-- it again is harmless — but it does not need to be run again there.
--
-- Panel note 5: a passenger must be able to see what they get for
-- the whole-day price before they book. Today the rental card shows
-- name, operator, price and capacity — nothing about the boat's gear.
--
-- Inclusions live on bangkas, not boat_rentals: they describe the
-- boat's own equipment, so they are true of every charter of that
-- boat and can be shown in the catalog BEFORE a rental row exists.
--
-- `inclusions` is a key array, not free text, so the same item reads
-- identically on every boat and stays filterable later. The CHECK
-- pins it to the known keys — a typo from any client is rejected by
-- the database, not just by the form. `inclusions_note` is the
-- operator's own sentence for anything the list cannot say.
--
-- Keys mirror RENTAL_INCLUSIONS in src/config/rentalInclusions.ts.
-- Adding an item means editing both.
--
-- Run manually in the SQL editor, after 103.
-- No demo reset.
-- =============================================================
ALTER TABLE bangkas ADD COLUMN IF NOT EXISTS inclusions TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE bangkas ADD COLUMN IF NOT EXISTS inclusions_note TEXT;

-- `<@` is "contained by": every element must be a known key. Immutable,
-- so it is a legal CHECK — no trigger needed.
ALTER TABLE bangkas DROP CONSTRAINT IF EXISTS bangkas_inclusions_known;
ALTER TABLE bangkas ADD CONSTRAINT bangkas_inclusions_known
  CHECK (inclusions <@ ARRAY[
    'boatman', 'fuel', 'life_jackets', 'snorkeling',
    'cooler', 'floaters', 'shade', 'water'
  ]::TEXT[]);

ALTER TABLE bangkas DROP CONSTRAINT IF EXISTS bangkas_inclusions_note_len;
ALTER TABLE bangkas ADD CONSTRAINT bangkas_inclusions_note_len
  CHECK (inclusions_note IS NULL OR char_length(inclusions_note) <= 200);

-- Existing boats start with the three a bangka charter always carries,
-- so the catalog is not blank the first time it opens. Operators edit
-- from there; this only touches rows nobody has set yet.
UPDATE bangkas
  SET inclusions = ARRAY['boatman', 'fuel', 'life_jackets']
  WHERE inclusions = '{}';

NOTIFY pgrst, 'reload schema';
