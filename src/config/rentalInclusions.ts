/**
 * What a whole-day charter includes.
 *
 * A fixed list rather than free text: the same item then reads identically
 * on every boat, and the passenger can compare two charters without parsing
 * two operators' wording. Migration 104 pins the DB to these same keys, so
 * an unknown key is rejected server-side, not just by the form.
 *
 * Adding an item means editing BOTH this list and the CHECK in 104.
 *
 * Vector icons, not emoji — the app-wide rule (see the bangkero Profile
 * menu): emoji are drawn by the OS, so the same chip looked different on the
 * Android demo phone than on iOS, and multi-part ones like 🧑‍✈️ can split
 * into two glyphs on older Android.
 */
import type { IconName } from '../components/Icon';

export interface RentalInclusion {
  key: string;
  label: string;
  icon: IconName;
}

export const RENTAL_INCLUSIONS: RentalInclusion[] = [
  { key: 'boatman', label: 'Boatman & crew', icon: 'crew' },
  { key: 'fuel', label: 'Fuel', icon: 'fuel' },
  { key: 'life_jackets', label: 'Life jackets', icon: 'lifeJacket' },
  { key: 'snorkeling', label: 'Snorkelling gear', icon: 'snorkel' },
  { key: 'cooler', label: 'Cooler / ice box', icon: 'cooler' },
  { key: 'floaters', label: 'Floaters', icon: 'floater' },
  { key: 'shade', label: 'Shade / canopy', icon: 'shade' },
  { key: 'water', label: 'Drinking water', icon: 'water' },
];

const BY_KEY = new Map(RENTAL_INCLUSIONS.map((i) => [i.key, i]));

/**
 * Resolve stored keys to display rows, in the order above rather than the
 * order they were saved — two boats with the same gear then list it the
 * same way. An unrecognised key (older row, hand-edited data) is dropped
 * rather than rendered raw.
 */
export function resolveInclusions(keys: string[] | null | undefined): RentalInclusion[] {
  if (!keys || keys.length === 0) return [];
  const set = new Set(keys);
  return RENTAL_INCLUSIONS.filter((i) => set.has(i.key));
}

/** Drop anything the DB would reject, so a bad key never reaches Supabase. */
export function sanitizeInclusions(keys: string[]): string[] {
  return RENTAL_INCLUSIONS.filter((i) => keys.includes(i.key)).map((i) => i.key);
}

export const INCLUSION_NOTE_MAX = 200;

export function inclusionLabel(key: string): string | null {
  return BY_KEY.get(key)?.label ?? null;
}
