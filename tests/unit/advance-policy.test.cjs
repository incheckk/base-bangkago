const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_ADVANCE_POLICY,
  advancePolicyCopy,
  depositAmount,
  refundCutoffPassed,
  refundDue,
  remainderAmount,
  sailingDateTime,
} = require('./load-ts.cjs')('src/utils/advance-policy.ts');

test('depositAmount rounds the fare share to whole pesos', () => {
  assert.equal(depositAmount(1000), 500);
  assert.equal(depositAmount(1001), 501);
  assert.equal(depositAmount(999, 0.5), 500);
  assert.equal(depositAmount(1000, 0.3), 300);
});

test('depositAmount + remainderAmount always add up to the fare', () => {
  for (const fare of [0, 1, 70, 999, 1000, 1234]) {
    for (const pct of [0.1, 0.25, 0.5]) {
      assert.equal(
        depositAmount(fare, pct) + remainderAmount(fare, pct),
        fare,
        `fare ${fare} at ${pct}`
      );
    }
  }
});

test('an out-of-range or missing pct falls back to the 50% default', () => {
  assert.equal(depositAmount(1000, 0), 500);
  assert.equal(depositAmount(1000, -0.2), 500);
  assert.equal(depositAmount(1000, 1.5), 500);
  assert.equal(depositAmount(1000, NaN), 500);
  assert.equal(depositAmount(1000, null), 500);
  assert.equal(DEFAULT_ADVANCE_POLICY.depositPct, 0.5);
});

test('sailingDateTime anchors the slot at UTC+08:00', () => {
  const sailing = sailingDateTime('2026-11-30', '17:00');
  assert.equal(sailing.toISOString(), '2026-11-30T09:00:00.000Z');
  // A rental has no slot: it is refundable until local midnight.
  assert.equal(
    sailingDateTime('2026-11-30', null).toISOString(),
    '2026-11-29T16:00:00.000Z'
  );
  assert.equal(sailingDateTime(null, '08:00'), null);
  assert.equal(sailingDateTime('not-a-date', '08:00'), null);
});

test('refundCutoffPassed is inclusive at the cutoff boundary', () => {
  const sailing = new Date('2026-11-30T09:00:00.000Z');
  const cutoff = new Date(sailing.getTime() - 24 * 60 * 60 * 1000);
  assert.equal(refundCutoffPassed(sailing, 24, cutoff), false);
  assert.equal(refundCutoffPassed(sailing, 24, new Date(cutoff.getTime() + 1)), true);
  assert.equal(refundCutoffPassed(sailing, 24, new Date(cutoff.getTime() - 1)), false);
});

test('refundDue pays the full deposit before the cutoff and nothing after', () => {
  const sailing = new Date('2026-11-30T09:00:00.000Z');
  const before = new Date('2026-11-28T09:00:00.000Z');
  const after = new Date('2026-11-29T10:00:00.000Z');
  assert.equal(refundDue(500, sailing, 24, before), 500);
  assert.equal(refundDue(500, sailing, 24, after), 0);
});

test('refundDue forfeits a no-show even before the cutoff', () => {
  const sailing = new Date('2026-11-30T09:00:00.000Z');
  const early = new Date('2026-11-20T00:00:00.000Z');
  assert.equal(refundDue(500, sailing, 24, early, true), 0);
  assert.equal(refundDue(500, null, 24, early), 0);
});

test('rentals use the rental-date midnight as the sailing instant', () => {
  const sailing = sailingDateTime('2026-12-05', null);
  const cutoff = new Date(sailing.getTime() - 24 * 60 * 60 * 1000);
  assert.equal(refundDue(3500, sailing, 24, new Date(cutoff.getTime() - 1)), 3500);
  assert.equal(refundDue(3500, sailing, 24, new Date(cutoff.getTime() + 1)), 0);
});

test('advancePolicyCopy states the live share and cutoff', () => {
  const copy = advancePolicyCopy(0.3, 48);
  assert.equal(copy.length, 4);
  assert.match(copy[0], /30%/);
  assert.match(copy[1], /48 hours/);
  assert.match(copy[2], /48 hours/);
  assert.match(copy[3], /Same-day/);
});
