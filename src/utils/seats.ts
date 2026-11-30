/**
 * Passenger seats on a boat — net capacity (panel notes 1 and 3).
 *
 * `bangkas.capacity` is everyone the boat carries. Two kinds of people take
 * places that a passenger can't book:
 *   - the bangkero, always aboard — always 1;
 *   - their crew (`crew_count`), the helpers besides the bangkero — 0 or more.
 *
 *   seats = capacity − 1 (bangkero) − crew
 *
 * A 19-capacity boat whose bangkero sails with 1 crew seats 17; a
 * 10-capacity boat with 1 crew seats 8.
 *
 * Every screen that shows or limits passengers goes through this, so the
 * catalog, the boat profile, the rental form and the bangkero's own profile
 * can never disagree about the number.
 *
 * Price tiers stay on the raw capacity — they describe the size of the boat,
 * not how many seats are left on it.
 */
export const BANGKERO_ABOARD = 1;

export function passengerSeats(capacity: number, crewCount: number): number {
  const seats = Math.floor(capacity) - BANGKERO_ABOARD - Math.floor(crewCount);
  // capacity is 10–25 and crew 0–5, so this floor is never reached by valid
  // data; it only keeps a bad row from offering zero or negative seats.
  return Math.max(1, seats);
}
