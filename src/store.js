'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');
const { windowLength, lastDue, nextDue } = require('./schedule');

const SECOND = 1000;
const MIN_EVERY = 30; // seconds
const MAX_EVERY = 7 * 86_400; // a week, in seconds

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

class ValidationError extends Error {}

function validate(input) {
  if (!input || typeof input !== 'object') throw new ValidationError('Date invalide.');

  const name = typeof input.name === 'string'
    ? input.name.replace(/\p{Cc}/gu, ' ').trim()
    : '';
  if (!name || name.length > 80) {
    throw new ValidationError('Scrie ce vrei sa faci (maxim 80 de caractere).');
  }

  // Files and pages from before seconds existed send whole minutes.
  const everySeconds = input.everySeconds === undefined && Number.isInteger(input.everyMinutes)
    ? input.everyMinutes * 60
    : input.everySeconds;
  if (!Number.isInteger(everySeconds) || everySeconds < MIN_EVERY || everySeconds > MAX_EVERY) {
    throw new ValidationError('Frecventa trebuie sa fie intre 30 de secunde si 7 zile.');
  }
  // Nobody needs "every 1h30 and 30 seconds".
  if (everySeconds >= 3600 && everySeconds % 60) {
    throw new ValidationError('Peste o ora, frecventa se da in minute intregi.');
  }
  // Nor "every 1 day and 2 hours".
  if (everySeconds >= 86_400 && everySeconds % 86_400) {
    throw new ValidationError('Peste o zi, frecventa se da in zile intregi.');
  }

  let window = null;
  if (input.window !== null && input.window !== undefined) {
    const { from, to } = input.window;
    if (!TIME.test(from) || !TIME.test(to)) throw new ValidationError('Alege ambele ore.');
    if (from === to) throw new ValidationError('Orele trebuie sa fie diferite.');
    window = { from, to };
    if (everySeconds > windowLength(window) * 60) {
      throw new ValidationError('Frecventa e mai mare decat intervalul ales.');
    }
  }
  return { name, window, everySeconds };
}

const MAX_AHEAD = 366 * 86_400 * SECOND;

// When a card starts: null for now, else a time (ms) in the coming year.
// `current` is the card's own start, which may be kept even once it passed.
function validateStart(input, now, current = null) {
  if (input === null || input === undefined) return null;
  if (!Number.isInteger(input)) throw new ValidationError('Date invalide.');
  if (input === current) return input;
  if (input <= now) throw new ValidationError('Ora de inceput a trecut.');
  if (input > now + MAX_AHEAD) throw new ValidationError('Poti incepe cel mult peste un an.');
  return input;
}

const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PHONES = 10;
const TOPIC_LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';

// An ntfy topic name, or null when none was given.
function validateTopic(input) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') throw new ValidationError('Date invalide.');
  const topic = input.trim();
  if (!topic) return null;
  if (!TOPIC.test(topic)) {
    throw new ValidationError('Numele poate avea doar litere, cifre, - si _ (maxim 64).');
  }
  return topic;
}

// Anyone who knows an ntfy.sh topic can read it, so new ones are hard to guess.
function newTopic() {
  const letters = Array.from({ length: 10 }, () => TOPIC_LETTERS[randomInt(TOPIC_LETTERS.length)]);
  return `moveyoself-${letters.join('')}`;
}

// The server PC's local date: one calendar for every device.
function dayKey(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Hell Yeahs per day; files from before had none.
function readTally(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw)
    .filter(([day, count]) => DAY.test(day) && Number.isInteger(count) && count > 0));
}

const MAX_NAME = 30;

// A user's name as typed, cleaned like a card name.
function validateName(input) {
  const name = typeof input === 'string' ? input.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > MAX_NAME) {
    throw new ValidationError(`Scrie-ti numele (maxim ${MAX_NAME} de caractere).`);
  }
  return name;
}

// Two names are the same user when they differ only in case, spaces or accents: Mama = mamă.
const nameKey = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const ownerOf = (raw) => (typeof raw === 'string' && raw ? raw : null);

function readUsers(raw) {
  if (!Array.isArray(raw)) return [];
  const users = [];
  for (const u of raw) {
    if (typeof u?.id !== 'string' || !u.id) continue;
    let name;
    try {
      name = validateName(u.name);
    } catch {
      continue;
    }
    const key = nameKey(name);
    if (users.some((other) => other.id === u.id || other.key === key)) continue;
    users.push({ id: u.id, name, key, createdAt: Number.isFinite(u.createdAt) ? u.createdAt : 0 });
  }
  return users;
}

// Each phone has its own ntfy topic and belongs to one user. Files from before kept
// one shared topic, then a list of topics with no owner: those wait for the first user.
function readSettings(raw) {
  const listed = Array.isArray(raw?.phones) ? raw.phones : [raw?.ntfyTopic];
  const phones = [];
  for (const entry of listed) {
    const topic = typeof entry === 'string' ? entry : entry?.topic;
    if (typeof topic !== 'string' || !TOPIC.test(topic)) continue;
    if (phones.some((p) => p.topic === topic)) continue;
    phones.push({ topic, userId: typeof entry === 'string' ? null : ownerOf(entry.userId) });
  }
  const users = readUsers(raw?.users);
  const pcUser = users.some((u) => u.id === raw?.pcUser) ? raw.pcUser : null;
  return { phones, users, pcUser };
}

function createStore(dir) {
  const file = path.join(dir, 'data.json');
  let activities = [];
  let settings = { phones: [], users: [], pcUser: null };

  fs.mkdirSync(dir, { recursive: true });
  let raw = null;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    // Only a missing file means "empty"; anything else must not lead to an overwrite.
    if (err.code !== 'ENOENT') throw err;
  }
  if (raw !== null) {
    try {
      const data = JSON.parse(raw);
      activities = data.activities.map((a) => {
        if (typeof a.id !== 'string' || !Number.isFinite(a.createdAt)) throw new Error('bad record');
        const owed = Number.isInteger(a.owed) && a.owed > 0 ? a.owed : 0;
        const anchor = Number.isFinite(a.anchor) ? a.anchor : null;
        const startsAt = Number.isFinite(a.startsAt) ? a.startsAt : null;
        const pausedLeft = startsAt === null && Number.isFinite(a.pausedLeft) && a.pausedLeft >= 0
          ? a.pausedLeft
          : null;
        return {
          id: a.id,
          userId: ownerOf(a.userId), // null: from before users, waiting for the first one
          ...validate(a),
          createdAt: a.createdAt,
          anchor,
          owed,
          doneByDay: readTally(a.doneByDay),
          pausedLeft,
          startsAt,
          // Only a paused card, or one that starts later, can be folded away.
          collapsed: a.collapsed === true && (pausedLeft !== null || startsAt !== null),
        };
      });
      settings = readSettings(data.settings);
    } catch {
      activities = [];
      fs.renameSync(file, path.join(dir, `data.bad-${Date.now()}.json`));
    }
  }

  function write(next) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, file);
    ({ activities, settings } = next);
  }
  const save = (next) => write({ activities: next, settings });

  // owed = reminders not yet answered with "Hell Yeah". The first lights the card,
  // every further one is a skip. Each answered one is counted on the day it was answered.
  // A card of this user: another user's card counts as missing.
  const mine = (id, userId) => activities.find((a) => a.id === id && a.userId === userId);

  // `counted`: a paid-off reminder counts as a Hell Yeah; a Hell Nah only takes it away.
  function changeOwed(found, by, now, counted = true) {
    if (!found) return false;
    const owed = Math.max(0, found.owed + by);
    if (owed === found.owed) return true;
    let { doneByDay } = found;
    if (owed < found.owed && counted) {
      const day = dayKey(now);
      doneByDay = { ...doneByDay, [day]: (doneByDay[day] ?? 0) + 1 };
    }
    save(activities.map((a) => (a === found ? { ...a, owed, doneByDay } : a)));
    return true;
  }

  function setCollapsed(userId, id, collapsed) {
    const found = mine(id, userId);
    if (!found) return false;
    if (collapsed && found.pausedLeft === null && found.startsAt === null) {
      throw new ValidationError('Doar un card pe pauza sau care incepe mai tarziu se poate strange.');
    }
    if (found.collapsed !== collapsed) {
      save(activities.map((a) => (a === found ? { ...a, collapsed } : a)));
    }
    return true;
  }

  const setSettings =(changes) => write({ activities, settings: { ...settings, ...changes } });
  const phonesOf = (userId) => settings.phones.filter((p) => p.userId === userId).map((p) => p.topic);

  return {
    // Every card with no user given (for the reminder tick), else only that user's.
    list: (userId) => (userId === undefined ? activities : activities.filter((a) => a.userId === userId)),
    phones: (userId) => phonesOf(userId),
    // The phones a card's reminder goes to.
    phonesFor: (activity) => phonesOf(activity.userId),

    // A name finds its user, or makes a new one: there is never a second user with the same name.
    // The very first user takes the cards and phones from before users existed.
    login(input) {
      const name = validateName(input);
      const key = nameKey(name);
      const found = settings.users.find((u) => u.key === key);
      if (found) return { user: found, created: false };
      const user = { id: randomUUID(), name, key, createdAt: Date.now() };
      const first = settings.users.length === 0;
      const claim = (record) => (first && record.userId === null ? { ...record, userId: user.id } : record);
      write({
        activities: activities.map(claim),
        settings: { ...settings, users: [...settings.users, user], phones: settings.phones.map(claim) },
      });
      return { user, created: true };
    },
    userById: (id) => settings.users.find((u) => u.id === id) ?? null,
    // The user last seen in a browser on the server PC: the Windows pop-ups are theirs.
    pcUser: () => settings.pcUser,
    setPcUser(id) {
      if (settings.pcUser !== id) setSettings({ pcUser: id });
    },

    // Adding a topic this user already has changes nothing; no topic means a new random one.
    // A topic another user had moves to this one: it is on this user's phone now.
    addPhone(userId, input) {
      const topic = validateTopic(input) ?? newTopic();
      const mine = phonesOf(userId);
      if (mine.includes(topic)) return topic;
      if (mine.length >= MAX_PHONES) throw new ValidationError('Prea multe telefoane.');
      const others = settings.phones.filter((p) => p.topic !== topic);
      setSettings({ phones: [...others, { topic, userId }] });
      return topic;
    },
    removePhone(userId, topic) {
      if (!phonesOf(userId).includes(topic)) return false;
      setSettings({ phones: settings.phones.filter((p) => p.topic !== topic) });
      return true;
    },
    clearPhones(userId) {
      setSettings({ phones: settings.phones.filter((p) => p.userId !== userId) });
    },
    // The server's reminder tick, for any user's card.
    remind: (id) => changeOwed(activities.find((a) => a.id === id), 1),
    done: (userId, id, now = Date.now()) => changeOwed(mine(id, userId), -1, now),
    // Hell Nah: one reminder goes away without being done, so nothing is counted.
    nah: (userId, id) => changeOwed(mine(id, userId), -1, Date.now(), false),
    add(userId, input, now = Date.now()) {
      const values = validate(input);
      const activity = {
        id: randomUUID(),
        userId,
        ...values,
        createdAt: now,
        anchor: null,
        owed: 0,
        doneByDay: {},
        pausedLeft: null,
        startsAt: validateStart(input.startsAt, now),
        collapsed: false,
      };
      save([...activities, activity]);
      return activity;
    },
    // A new frequency or interval continues from the last reminder.
    update(userId, id, input, now = Date.now()) {
      const found = mine(id, userId);
      if (!found) return false;
      const values = validate(input);
      const startsAt = validateStart(input.startsAt, now, found.startsAt);
      let changes;
      if (startsAt !== null) {
        // Starts later: waits, never paused, and counts from its start.
        changes = { startsAt, anchor: null, pausedLeft: null };
      } else if (found.startsAt !== null) {
        // Was waiting, starts now: the first reminder is one round from now.
        changes = { startsAt: null, anchor: values.window ? null : now, pausedLeft: null };
      } else {
        const rescheduled = values.everySeconds !== found.everySeconds
          || values.window?.from !== found.window?.from
          || values.window?.to !== found.window?.to;
        const anchor = rescheduled ? lastDue(found, now) : found.anchor;
        // A paused card stays paused, never with more time left than one round.
        const pausedLeft = found.pausedLeft === null
          ? null
          : Math.min(found.pausedLeft, values.everySeconds * SECOND);
        changes = { anchor, pausedLeft };
      }
      const next = { ...found, ...values, ...changes };
      // Only a paused or waiting card stays folded.
      next.collapsed = found.collapsed && (next.pausedLeft !== null || next.startsAt !== null);
      save(activities.map((a) => (a === found ? next : a)));
      return true;
    },
    // The start time came: the card runs like any other. "Mereu" just rang at its start,
    // so it counts from there. It opens up if it was folded.
    start(id) {
      const found = activities.find((a) => a.id === id);
      if (!found || found.startsAt === null) return false;
      const anchor = found.window ? null : found.startsAt;
      save(activities.map((a) => (a === found ? { ...a, startsAt: null, anchor, collapsed: false } : a)));
      return true;
    },
    // Freezes the countdown with the time it has left; skips stay as they are.
    pause(userId, id, now = Date.now()) {
      const found = mine(id, userId);
      if (!found) return false;
      if (found.startsAt !== null) throw new ValidationError('Cardul inca nu a inceput.');
      if (found.pausedLeft !== null) return true;
      const due = nextDue(found, now);
      const pausedLeft = due === null ? found.everySeconds * SECOND : Math.max(0, due - now);
      save(activities.map((a) => (a === found ? { ...a, pausedLeft } : a)));
      return true;
    },
    // The countdown continues from where it froze: the next reminder is the time left from now.
    // A card with hours resumed outside them waits for its next interval as usual.
    resume(userId, id, now = Date.now()) {
      const found = mine(id, userId);
      if (!found) return false;
      if (found.pausedLeft === null) return true;
      const anchor = now + found.pausedLeft - found.everySeconds * SECOND;
      // Playing a folded card opens it again.
      save(activities.map((a) => (a === found ? { ...a, anchor, pausedLeft: null, collapsed: false } : a)));
      return true;
    },
    // A paused card folds down to its name; a running one always shows in full.
    collapse: (userId, id) => setCollapsed(userId, id, true),
    expand: (userId, id) => setCollapsed(userId, id, false),
    // The timer starts over from the full frequency: the next reminder is one round from now,
    // or a paused card keeps one full round left. Skips and Hell Yeahs stay as they are.
    restart(userId, id, now = Date.now()) {
      const found = mine(id, userId);
      if (!found) return false;
      if (found.startsAt !== null) throw new ValidationError('Cardul inca nu a inceput.');
      const changes = found.pausedLeft === null
        ? { anchor: now }
        : { pausedLeft: found.everySeconds * SECOND };
      save(activities.map((a) => (a === found ? { ...a, ...changes } : a)));
      return true;
    },
    // The listed cards swap places among themselves; any card not listed stays where it is.
    reorder(userId, ids) {
      if (!Array.isArray(ids) || new Set(ids).size !== ids.length) {
        throw new ValidationError('Date invalide.');
      }
      const queue = ids.map((id) => mine(id, userId)).filter(Boolean);
      const listed = new Set(queue);
      save(activities.map((a) => (listed.has(a) ? queue.shift() : a)));
    },
    remove(userId, id) {
      const found = mine(id, userId);
      if (!found) return false;
      const next = activities.filter((a) => a !== found);
      save(next);
      return true;
    },
  };
}

module.exports = { createStore, validate, validateTopic, validateName, nameKey, ValidationError, dayKey };
