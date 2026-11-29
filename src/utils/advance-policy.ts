// =============================================================
// Advance-booking payment policy (migration 103).
//
// One place for the client-side rules that mirror the SQL helpers:
//   * deposit = round(fare × pct)
//   * full refund while now <= sailing − cutoff
//   * forfeited inside the cutoff or on a no-show
//   * same-day bookings carry no deposit
//
// No runtime imports on purpose: tests/unit/load-ts.cjs loads this
// module directly with the TypeScript transpiler.
// =============================================================

export const DEFAULT_ADVANCE_DEPOSIT_PCT = 0.5;
export const DEFAULT_ADVANCE_CUTOFF_HOURS = 24;

export interface AdvancePaymentPolicy {
  depositPct: number;
  cutoffHours: number;
}

export const DEFAULT_ADVANCE_POLICY: AdvancePaymentPolicy = {
  depositPct: DEFAULT_ADVANCE_DEPOSIT_PCT,
  cutoffHours: DEFAULT_ADVANCE_CUTOFF_HOURS,
};

function safePct(pct?: number | null): number {
  return Number.isFinite(pct) && (pct as number) > 0 && (pct as number) <= 1
    ? (pct as number)
    : DEFAULT_ADVANCE_DEPOSIT_PCT;
}

function safeCutoff(hours?: number | null): number {
  return Number.isFinite(hours) && (hours as number) > 0
    ? (hours as number)
    : DEFAULT_ADVANCE_CUTOFF_HOURS;
}

/** Deposit for a fare, in whole pesos — same rounding as the SQL helper. */
export function depositAmount(fare: number, pct?: number | null): number {
  const value = Number.isFinite(fare) ? Math.max(0, fare) : 0;
  return Math.round(value * safePct(pct));
}

/** What the passenger pays in cash onboard. */
export function remainderAmount(fare: number, pct?: number | null): number {
  const value = Number.isFinite(fare) ? Math.max(0, fare) : 0;
  return Math.max(0, value - depositAmount(value, pct));
}

/**
 * Sailing instant in Manila time. `dateIso` is YYYY-MM-DD; a missing or
 * malformed slot falls back to local midnight. The explicit +08:00 offset
 * makes the result correct regardless of the phone's timezone.
 */
export function sailingDateTime(
  dateIso?: string | null,
  time?: string | null
): Date | null {
  if (!dateIso) return null;
  const slot = time && /^\d{2}:\d{2}$/.test(time) ? time : '00:00';
  const parsed = new Date(`${dateIso}T${slot}:00+08:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** True once the full-refund window has closed. */
export function refundCutoffPassed(
  sailing: Date | null,
  cutoffHours?: number | null,
  now: Date = new Date()
): boolean {
  if (!sailing) return true;
  const cutoffMs = sailing.getTime() - safeCutoff(cutoffHours) * 60 * 60 * 1000;
  return now.getTime() > cutoffMs;
}

/** Refundable deposit: full before the cutoff, 0 after it or on a no-show. */
export function refundDue(
  deposit: number,
  sailing: Date | null,
  cutoffHours?: number | null,
  now: Date = new Date(),
  noShow = false
): number {
  if (noShow || !sailing) return 0;
  if (refundCutoffPassed(sailing, cutoffHours, now)) return 0;
  return Math.max(0, deposit);
}

/** Human copy shared by every screen that states the policy. */
export function advancePolicyCopy(
  pct?: number | null,
  cutoffHours?: number | null
): string[] {
  const pctLabel = Math.round(safePct(pct) * 100);
  const cutoff = safeCutoff(cutoffHours);
  return [
    `${pctLabel}% of the fare confirms an advance booking. The balance is paid in cash onboard.`,
    `Cancel at least ${cutoff} hours before sailing for a full deposit refund.`,
    `Cancelling inside ${cutoff} hours, or not showing up, forfeits the deposit.`,
    'Same-day bookings need no deposit — pay the fare onboard.',
  ];
}
