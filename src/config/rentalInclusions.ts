/**
 * What a whole-day charter includes.
 *
 * A fixed list rather than free text: the same item then reads identically
 * on every boat, and the passenger can compare two charters without parsing
 * two operators' wording. Migration 104 pins the DB to these same keys, so
 * an unknown key is rejected server-side, not just by the form.
 *
 * Adding a fixed item means editing BOTH this list and the CHECK in 104.
 * The bangkero can also add their own items (107), each with a picked
 * icon; those are free text, capped and sanitized in one place below.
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

/** One item the bangkero typed in themselves (custom_inclusions, 107). */
export interface CustomRentalInclusion {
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

// -------------------------------------------------------------
// Custom items (107). Free text with a picked icon, stored as
// [{"label":"Lunch","icon":"star"}]. Bounds live here so the form,
// the service and the DB agree on what is acceptable.
// -------------------------------------------------------------

export const CUSTOM_INCLUSION_MAX = 6;
export const CUSTOM_INCLUSION_LABEL_MAX = 40;
export const CUSTOM_INCLUSION_LABEL_MIN = 2;

/** The icons a bangkero can pick — the fixed palette plus general ones. */
export const CUSTOM_INCLUSION_ICONS: { icon: IconName; label: string }[] = [
  { icon: 'crew', label: 'Crew' },
  { icon: 'fuel', label: 'Fuel' },
  { icon: 'lifeJacket', label: 'Safety gear' },
  { icon: 'snorkel', label: 'Snorkelling' },
  { icon: 'cooler', label: 'Cooler' },
  { icon: 'floater', label: 'Floaters' },
  { icon: 'shade', label: 'Shade' },
  { icon: 'water', label: 'Water' },
  { icon: 'boat', label: 'Boat' },
  { icon: 'anchor', label: 'Anchor' },
  { icon: 'people', label: 'People' },
  { icon: 'cash', label: 'Cash' },
  { icon: 'star', label: 'Highlight' },
  { icon: 'island', label: 'Island' },
  { icon: 'parcel', label: 'Cargo' },
  { icon: 'check', label: 'Included' },
];

const CUSTOM_ICONS = new Set<string>(CUSTOM_INCLUSION_ICONS.map((i) => i.icon));

/**
 * Shape anything (DB jsonb, route param, draft) into a safe custom list:
 * trims labels, drops unknown icons and lengths the form would reject at
 * the DB, dedupes case-insensitively (first one wins) and caps the list.
 * A bad row can never crash a passenger screen or reach the CHECK in 107.
 */
export function sanitizeCustomInclusions(value: unknown): CustomRentalInclusion[] {
  if (!Array.isArray(value)) return [];
  const out: CustomRentalInclusion[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as { label?: unknown; icon?: unknown };
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    const icon = typeof entry.icon === 'string' ? entry.icon : '';
    if (label.length < CUSTOM_INCLUSION_LABEL_MIN || label.length > CUSTOM_INCLUSION_LABEL_MAX) continue;
    if (!CUSTOM_ICONS.has(icon)) continue;
    const dedupeKey = label.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ label, icon: icon as IconName });
    if (out.length === CUSTOM_INCLUSION_MAX) break;
  }
  return out;
}

/** Stored custom items → display rows, appended after the fixed list. */
export function resolveCustomInclusions(value: unknown): RentalInclusion[] {
  return sanitizeCustomInclusions(value).map((i, index) => ({
    key: `custom-${index}`,
    label: i.label,
    icon: i.icon,
  }));
}

/** Everything a passenger sees: fixed checklist in canonical order, then custom. */
export function allInclusions(
  keys: string[] | null | undefined,
  custom: unknown
): RentalInclusion[] {
  return [...resolveInclusions(keys), ...resolveCustomInclusions(custom)];
}
