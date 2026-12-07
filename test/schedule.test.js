'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { nextDue, lastDue, isDue } = require('../src/schedule');

const at = (day, h, m = 0, s = 0) => new Date(2026, 5, day, h, m, s).getTime();
const always = { everySeconds: 1800, window: null, createdAt: at(1, 10, 7) };
const work = { everySeconds: 1800, window: { from: '09:00', to: '17:00' }, createdAt: at(1, 0) };
const night = { everySeconds: 3600, window: { from: '22:00', to: '02:00' }, createdAt: at(1, 0) };

test('a Mereu card that starts later rings at its start, then every round after it', () => {
  const later = { ...always, startsAt: at(2, 0) };
  assert.equal(nextDue(later, at(1, 12)), at(2, 0));
  assert.equal(nextDue(later, at(2, 0)), at(2, 0, 30));
  assert.equal(lastDue(later, at(1, 23)), null);
  assert.equal(isDue(later, at(1, 23, 59, 59), at(2, 0)), true);
  assert.equal(isDue(later, at(1, 12), at(1, 12, 30)), false);
});

test('a card with hours that starts later waits for its first reminder after the start', () => {
  const later = { ...work, startsAt: at(2, 10, 10) };
  assert.equal(nextDue(later, at(1, 12)), at(2, 10, 30));
  const evening = { ...work, startsAt: at(2, 18) };
  assert.equal(nextDue(evening, at(2, 12)), at(3, 9, 30));
});

test('Mereu counts from creation, so a restart keeps the rhythm', () => {
  assert.equal(nextDue(always, at(1, 10, 7)), at(1, 10, 37));
  assert.equal(nextDue(always, at(1, 10, 37)), at(1, 11, 7));
  assert.equal(nextDue(always, at(2, 3, 20)), at(2, 3, 37));
});

test('interval runs from start + N up to and including the end', () => {
  assert.equal(nextDue(work, at(2, 7)), at(2, 9, 30));
  assert.equal(nextDue(work, at(2, 9, 30)), at(2, 10));
  assert.equal(nextDue(work, at(2, 16, 45)), at(2, 17));
  assert.equal(nextDue(work, at(2, 17)), at(3, 9, 30));
});

test('overnight interval continues after midnight', () => {
  assert.equal(nextDue(night, at(2, 12)), at(2, 23));
  assert.equal(nextDue(night, at(2, 23, 30)), at(3, 0));
  assert.equal(nextDue(night, at(3, 1, 30)), at(3, 2));
  assert.equal(nextDue(night, at(3, 2)), at(3, 23));
});

test('fires exactly once around the due time', () => {
  assert.equal(isDue(work, at(2, 9, 29, 58), at(2, 9, 29, 59)), false);
  assert.equal(isDue(work, at(2, 9, 29, 59), at(2, 9, 30)), true);
  assert.equal(isDue(work, at(2, 9, 30), at(2, 9, 30, 1)), false);
});

test('reminders missed during sleep are dropped, slightly late ones fire', () => {
  assert.equal(isDue(work, at(2, 9, 15), at(2, 12, 10)), false);
  assert.equal(isDue(work, at(2, 9, 15), at(2, 12, 0, 40)), true);
});

test('a changed frequency continues from the last reminder', () => {
  const now = at(2, 10, 50);
  const change = (activity, minutes) =>
    ({ ...activity, everySeconds: minutes * 60, anchor: lastDue(activity, now) });
  const mereu = { ...always, createdAt: at(2, 10) };
  for (const activity of [mereu, work]) {
    assert.equal(lastDue(activity, now), at(2, 10, 30));
    assert.equal(nextDue(change(activity, 45), now), at(2, 11, 15));
    // 10:45 has already passed.
    assert.equal(nextDue(change(activity, 15), now), at(2, 11));
  }
  // Off the 09:00 grid today, back on it tomorrow.
  const hourly = change(work, 60);
  assert.equal(nextDue(hourly, now), at(2, 11, 30));
  assert.equal(nextDue(hourly, at(2, 16, 30)), at(3, 10));
  assert.equal(nextDue(change(work, 400), now), at(3, 15, 40));
});

test('last reminder of an interval', () => {
  assert.equal(lastDue(work, at(2, 9, 10)), at(1, 17));
  assert.equal(lastDue(night, at(3, 0, 30)), at(3, 0));
  assert.equal(lastDue({ ...work, createdAt: at(2, 10, 40) }, at(2, 10, 50)), null);
});
