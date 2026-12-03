const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CUSTOM_INCLUSION_MAX,
  allInclusions,
  resolveCustomInclusions,
  sanitizeCustomInclusions,
} = require('./load-ts.cjs')('src/config/rentalInclusions.ts');

test('sanitizeCustomInclusions accepts a valid stored row and trims the label', () => {
  assert.deepEqual(sanitizeCustomInclusions([{ label: '  Lunch  ', icon: 'star' }]), [
    { label: 'Lunch', icon: 'star' },
  ]);
});

test('sanitizeCustomInclusions drops anything the 107 CHECK or the form would reject', () => {
  for (const bad of [undefined, null, '[]', {}, 42]) {
    assert.deepEqual(sanitizeCustomInclusions(bad), [], String(bad));
  }

  assert.deepEqual(
    sanitizeCustomInclusions([
      null,
      'Lunch',
      [],
      {},
      { label: 'A', icon: 'star' }, // too short
      { label: 'x'.repeat(41), icon: 'star' }, // too long
      { label: 'Lunch', icon: 'rocket' }, // unknown icon
      { label: 'Lunch' }, // missing icon
      { icon: 'star' }, // missing label
      { label: 'Lunch', icon: 'star' },
    ]),
    [{ label: 'Lunch', icon: 'star' }]
  );
});

test('sanitizeCustomInclusions dedupes case-insensitively and keeps the first icon', () => {
  assert.deepEqual(
    sanitizeCustomInclusions([
      { label: 'Lunch', icon: 'star' },
      { label: 'lunch', icon: 'cash' },
      { label: 'Dinner', icon: 'cash' },
    ]),
    [
      { label: 'Lunch', icon: 'star' },
      { label: 'Dinner', icon: 'cash' },
    ]
  );
});

test(`sanitizeCustomInclusions caps the list at ${CUSTOM_INCLUSION_MAX}, in order`, () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    label: `Item ${i + 1}`,
    icon: 'star',
  }));
  assert.deepEqual(
    sanitizeCustomInclusions(rows).map((i) => i.label),
    ['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5', 'Item 6']
  );
});

test('resolveCustomInclusions gives each row a unique display key', () => {
  assert.deepEqual(
    resolveCustomInclusions([
      { label: 'Lunch', icon: 'star' },
      { label: 'Anchor', icon: 'anchor' },
    ]),
    [
      { key: 'custom-0', label: 'Lunch', icon: 'star' },
      { key: 'custom-1', label: 'Anchor', icon: 'anchor' },
    ]
  );
});

test('allInclusions lists the fixed checklist in canonical order, then custom items', () => {
  assert.deepEqual(
    allInclusions(['water', 'fuel'], [{ label: 'Lunch', icon: 'star' }]).map((i) => i.label),
    ['Fuel', 'Drinking water', 'Lunch']
  );
  assert.deepEqual(allInclusions(null, null), []);
});
