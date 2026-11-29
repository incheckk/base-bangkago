import type { BangkaType } from '../types/models';

/** Boat types as a passenger reads them — never the stored enum. */
const BANGKA_TYPE: Record<BangkaType, string> = {
  pump_boat: 'Pump boat',
  banca: 'Bangka',
  speed_boat: 'Speedboat',
  other: 'Other',
};

/** 'Pump_Boat', 'pump boat' and 'Pumpboat' all reduce to 'pumpboat'. */
const squash = (s: string) => s.toLowerCase().replace(/[\s_-]/g, '');

const BY_SQUASHED = new Map(
  (Object.keys(BANGKA_TYPE) as BangkaType[]).map((k) => [squash(k), BANGKA_TYPE[k]])
);

/**
 * Display label for `bangkas.bangka_type`.
 *
 * The column is free TEXT (002 has no CHECK), and the live data proves it:
 * the mobile app writes `pump_boat` while other rows hold `Pumpboat`. Both
 * are matched after squashing case, spaces and underscores, so one boat type
 * reads one way on every card. Anything still unrecognised is humanised
 * rather than shown raw, so an enum never reaches the screen.
 */
export function bangkaTypeLabel(type: string | null | undefined): string | null {
  if (!type) return null;
  const known = BY_SQUASHED.get(squash(type));
  if (known) return known;
  const words = type.replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}
