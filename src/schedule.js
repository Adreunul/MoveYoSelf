'use strict';

const MINUTE = 60_000;
const MAX_LATE = MINUTE;

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// Length in minutes; a window whose end is before its start runs past midnight.
function windowLength({ from, to }) {
  return (toMinutes(to) - toMinutes(from) + 1440) % 1440;
}

// The window that opens `offset` days from the day of `time`. Reminders count from `base`:
// the anchor (last reminder before an edit) if it falls in this window, else the start.
function windowOn(activity, time, offset) {
  const from = toMinutes(activity.window.from);
  const to = toMinutes(activity.window.to);
  const day = new Date(time);
  const at = (days, minutes) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, 0, minutes).getTime();
  const start = at(offset, from);
  const end = at(to < from ? offset + 1 : offset, to);
  const { anchor } = activity;
  const anchored = Number.isFinite(anchor) && anchor >= start && anchor <= end;
  return { base: anchored ? anchor : start, end, anchored };
}

// First reminder time (ms) strictly later than `after`.
function nextDue(activity, after) {
  // A card that starts later: "Mereu" rings at the start itself, a card with hours
  // waits for its first reminder after the start.
  const { startsAt } = activity;
  if (Number.isFinite(startsAt) && after < startsAt) {
    if (!activity.window) return startsAt;
    return nextDue({ ...activity, startsAt: null, anchor: null }, startsAt);
  }
  const step = activity.everySeconds * 1000;
  const firstSlot = (base) =>
    base + Math.max(1, Math.floor((after - base) / step) + 1) * step;

  if (!activity.window) return firstSlot(activity.anchor ?? startsAt ?? activity.createdAt);

  // Start from yesterday: an overnight window may still be open.
  for (let offset = -1; offset <= 3; offset++) {
    const { base, end } = windowOn(activity, after, offset);
    const slot = firstSlot(base);
    if (slot <= end) return slot;
  }
  return null;
}

// Latest reminder time (ms) at or before `now`; null if a window had none since yesterday.
// "Mereu" without a reminder yet gives the time it counts from.
function lastDue(activity, now) {
  // Not started yet: no reminder so far.
  if (Number.isFinite(activity.startsAt) && now < activity.startsAt) return null;
  const step = activity.everySeconds * 1000;
  const lastSlot = (base, until) => base + Math.max(0, Math.floor((until - base) / step)) * step;

  if (!activity.window) return lastSlot(activity.anchor ?? activity.startsAt ?? activity.createdAt, now);

  for (const offset of [0, -1]) {
    const { base, end, anchored } = windowOn(activity, now, offset);
    const slot = lastSlot(base, Math.min(now, end));
    // The start of a window is not a reminder.
    if ((slot > base || anchored) && slot >= activity.createdAt) return slot;
  }
  return null;
}

// Did a reminder fall due between the previous check and now?
// Anything more than a minute late (the PC was asleep) is dropped.
function isDue(activity, lastCheck, now) {
  // A paused card is frozen: no reminders, so no new skips.
  if (activity.pausedLeft !== null && activity.pausedLeft !== undefined) return false;
  const since = Math.max(lastCheck, now - MAX_LATE, activity.createdAt);
  const due = nextDue(activity, since);
  return due !== null && due <= now;
}

module.exports = { nextDue, lastDue, isDue, windowLength };
