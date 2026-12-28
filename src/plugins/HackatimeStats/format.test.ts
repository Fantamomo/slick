import assert from 'node:assert/strict';
import test from 'node:test';
import { duration, topPercent } from './format.ts';

test('duration formats hours and minutes', () => {
  assert.equal(duration(0), '0m');
  assert.equal(duration(-5), '0m');
  assert.equal(duration(59), '0m');
  assert.equal(duration(25 * 60), '25m');
  assert.equal(duration(2 * 3600), '2h');
  assert.equal(duration(3600 + 30 * 60), '1h 30m');
});

test('topPercent rounds up and never says top 0%', () => {
  assert.equal(topPercent(1, 1000), 1);
  assert.equal(topPercent(50, 100), 50);
  assert.equal(topPercent(51, 100), 51);
  assert.equal(topPercent(100, 100), 100);
});
