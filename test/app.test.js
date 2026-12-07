'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createStore, dayKey } = require('../src/store');
const { isDue, nextDue } = require('../src/schedule');
const { createApp } = require('../src/app');

const valid = { name: '10 flotari', window: null, everySeconds: 1800 };
const U = 'user-1'; // the owner of the cards in the store tests

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mya-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('activities survive a restart unchanged', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  store.add(U, valid);
  store.add(U, { ...valid, window: { from: '22:00', to: '02:00' } });
  assert.deepEqual(createStore(dir).list(), store.list());
});

test('a corrupt file is kept aside and the app starts empty', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'data.json'), '{ nope');
  assert.deepEqual(createStore(dir).list(), []);
  const kept = fs.readdirSync(dir).find((f) => f.startsWith('data.bad-'));
  assert.equal(fs.readFileSync(path.join(dir, kept), 'utf8'), '{ nope');
});

test('unanswered reminders add up, Hell Yeah pays them off, and both are saved', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const { id } = store.add(U, valid);
  const owed = () => createStore(dir).list()[0].owed;
  store.remind(id);
  store.remind(id);
  store.remind(id);
  assert.equal(owed(), 3);
  for (const expected of [2, 1, 0, 0]) {
    store.done(U, id);
    assert.equal(owed(), expected);
  }
  assert.equal(store.done(U, 'missing'), false);
});

test('Hell Nah takes a reminder away without counting a Hell Yeah', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const { id } = store.add(U, valid);
  const saved = () => createStore(dir).list()[0];
  store.remind(id);
  store.remind(id);
  for (const expected of [1, 0, 0]) {
    store.nah(U, id);
    assert.equal(saved().owed, expected);
  }
  assert.deepEqual(saved().doneByDay, {});
  assert.equal(store.nah('someone-else', id), false);
});

test('each Hell Yeah is counted on its day, survives a restart and goes away with its card', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const { id } = store.add(U, valid);
  const day = (date, hour) => new Date(2026, 11, date, hour).getTime();
  const tally = () => createStore(dir).list()[0].doneByDay;
  assert.deepEqual(tally(), {});
  for (let i = 0; i < 4; i++) store.remind(id);
  store.done(U, id, day(4, 9));
  store.done(U, id, day(4, 23));
  store.done(U, id, day(5, 0));
  assert.deepEqual(tally(), { '2026-12-04': 2, '2026-12-05': 1 });
  // Editing and reminders keep the history.
  store.update(U, id, { ...valid, name: 'Apa' });
  store.remind(id);
  assert.deepEqual(tally(), { '2026-12-04': 2, '2026-12-05': 1 });
  // Pressing with nothing owed counts nothing.
  store.done(U, id, day(5, 1));
  store.done(U, id, day(5, 1));
  assert.deepEqual(tally(), { '2026-12-04': 2, '2026-12-05': 3 });
  store.remove(U, id);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'), /2026-12/);
});

test('editing keeps the card and continues from its last reminder', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const before = store.add(U, valid);
  const { id, createdAt } = before;
  const MIN = 60_000;
  store.remind(id);

  store.update(U, id, { ...valid, name: 'Apa' }, createdAt + 50 * MIN);
  assert.deepEqual(store.list()[0], { ...before, name: 'Apa', owed: 1 });

  store.update(U, id, { ...valid, everySeconds: 2700 }, createdAt + 50 * MIN);
  const after = { ...before, everySeconds: 2700, anchor: createdAt + 30 * MIN, owed: 1 };
  assert.deepEqual(createStore(dir).list(), [after]);

  assert.throws(() => store.update(U, id, { ...valid, everySeconds: 0 }));
  assert.deepEqual(store.list(), [after]);
  assert.equal(store.update(U, 'missing', valid), false);
});

test('a paused card freezes its countdown and skips, and resumes from the time it had left', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const { id, createdAt } = store.add(U, valid); // every 30 minutes, "Mereu"
  const MIN = 60_000;
  const card = () => createStore(dir).list()[0];
  store.remind(id);
  store.remind(id);

  assert.equal(store.pause(U, id, createdAt + 40 * MIN), true);
  assert.equal(card().pausedLeft, 20 * MIN);
  // Pausing twice keeps the first frozen time.
  store.pause(U, id, createdAt + 50 * MIN);
  assert.equal(card().pausedLeft, 20 * MIN);
  // Hours pass: nothing falls due, the skips stay.
  for (let at = 41; at < 300; at += 7) {
    assert.equal(isDue(card(), createdAt + (at - 1) * MIN, createdAt + at * MIN), false);
  }
  assert.equal(card().owed, 2);
  // Editing keeps the pause, never longer than one round.
  store.update(U, id, { ...valid, everySeconds: 600 }, createdAt + 60 * MIN);
  assert.equal(card().pausedLeft, 10 * MIN);
  store.update(U, id, valid, createdAt + 60 * MIN);

  const resumedAt = createdAt + 300 * MIN;
  assert.equal(store.resume(U, id, resumedAt), true);
  assert.equal(card().pausedLeft, null);
  assert.equal(card().owed, 2);
  assert.equal(nextDue(card(), resumedAt), resumedAt + 10 * MIN);
  assert.equal(nextDue(card(), resumedAt + 10 * MIN), resumedAt + 40 * MIN);
  assert.equal(store.pause(U, 'missing'), false);
  assert.equal(store.resume(U, 'missing'), false);
});

test('a paused card with hours resumes inside them where it froze, outside them at the next interval', (t) => {
  const store = createStore(tempDir(t));
  const { id } = store.add(U, { ...valid, window: { from: '09:00', to: '17:00' } });
  const at = (date, hour, minute = 0) => new Date(2026, 11, date, hour, minute).getTime();
  const card = () => store.list()[0];

  store.pause(U, id, at(4, 10, 10)); // next was 10:30
  assert.equal(card().pausedLeft, 20 * 60_000);
  store.resume(U, id, at(4, 15, 0));
  assert.equal(nextDue(card(), at(4, 15, 0)), at(4, 15, 20));

  store.pause(U, id, at(4, 15, 5));
  store.resume(U, id, at(4, 20, 0));
  assert.equal(nextDue(card(), at(4, 20, 0)), at(5, 9, 30));
});

test('a data file from before pausing existed loads running', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    activities: [{ id: 'a', ...valid, createdAt: 1 }, { id: 'b', ...valid, createdAt: 1, pausedLeft: -5 }],
  }));
  assert.deepEqual(createStore(dir).list().map((a) => a.pausedLeft), [null, null]);
});

test('card order is saved and survives deleting, editing and adding', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => store.add(U, { ...valid, name }).id);
  const names = () => createStore(dir).list().map((x) => x.name).join('');
  store.reorder(U, [d, b, a, c]);
  assert.equal(names(), 'dbac');
  store.remove(U, b);
  assert.equal(names(), 'dac');
  store.update(U, a, { ...valid, name: 'A' });
  store.add(U, { ...valid, name: 'e' });
  assert.equal(names(), 'dAce');
  // Unlisted cards keep their place; deleted ones are ignored.
  store.reorder(U, [c, b, d]);
  assert.equal(names(), 'cAde');
  for (const bad of [undefined, 'x', [a, a]]) assert.throws(() => store.reorder(U, bad));
  assert.equal(names(), 'cAde');
});

test('a data file from before skips existed still loads', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    activities: [{ id: 'a', ...valid, createdAt: 1 }],
  }));
  assert.equal(createStore(dir).list()[0].owed, 0);
  assert.deepEqual(createStore(dir).list()[0].doneByDay, {});
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    activities: [{
      id: 'a', ...valid, createdAt: 1, doneByDay: { x: 1, '2026-12-04': -2, '2026-12-03': 1.5, '2026-12-02': 4 },
    }],
  }));
  assert.deepEqual(createStore(dir).list()[0].doneByDay, { '2026-12-02': 4 });
});

test('invalid activities are rejected', (t) => {
  const store = createStore(tempDir(t));
  for (const bad of [
    null,
    { ...valid, name: '  ' },
    { ...valid, name: 'x'.repeat(81) },
    { ...valid, everySeconds: 0 },
    { ...valid, everySeconds: 29 },
    { ...valid, everySeconds: 90.5 },
    { ...valid, everySeconds: '1800' },
    { ...valid, everySeconds: 7 * 86400 + 60 },
    { ...valid, everySeconds: 3630 },
    { ...valid, everySeconds: undefined, everyMinutes: 1.5 },
    { ...valid, window: { from: '09:00', to: '09:00' } },
    { ...valid, window: { from: '25:00', to: '09:00' } },
    { ...valid, window: { from: '09:00', to: '09:20' } },
  ]) assert.throws(() => store.add(U, bad));
  assert.equal(store.list().length, 0);
});

test('a frequency runs from 30 seconds to 7 days: whole minutes past an hour, whole days past a day', (t) => {
  const store = createStore(tempDir(t));
  for (const everySeconds of [30, 3330, 3600, 3660, 23 * 3600, 86400, 7 * 86400]) {
    assert.equal(store.add(U, { ...valid, everySeconds }).everySeconds, everySeconds);
  }
  for (const everySeconds of [2000 * 60, 86400 + 3600]) {
    assert.throws(() => store.add(U, { ...valid, everySeconds }), /zile intregi/);
  }
  // With hours, never longer than the hours themselves.
  const hours = { from: '09:00', to: '10:00' };
  assert.equal(store.add(U, { ...valid, window: hours, everySeconds: 3600 }).everySeconds, 3600);
  assert.throws(() => store.add(U, { ...valid, window: hours, everySeconds: 3660 }));
});

test('cards and pages from before seconds existed still work in minutes', (t) => {
  const dir = tempDir(t);
  const { everySeconds, ...old } = { ...valid, everyMinutes: 30 };
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    activities: [{ id: 'a', ...old, createdAt: 1 }],
  }));
  const store = createStore(dir);
  assert.equal(store.list()[0].everySeconds, 1800);
  assert.equal(store.list()[0].everyMinutes, undefined);
  assert.equal(store.add(U, { ...old, everyMinutes: 45 }).everySeconds, 2700);
  assert.equal(everySeconds, 1800);
});

test('a card every 45 seconds falls due every 45 seconds', () => {
  const card = { everySeconds: 45, window: null, createdAt: 1_000_000, anchor: null, pausedLeft: null };
  assert.equal(nextDue(card, card.createdAt), card.createdAt + 45_000);
  assert.equal(nextDue(card, card.createdAt + 45_000), card.createdAt + 90_000);
  assert.equal(isDue(card, card.createdAt + 44_000, card.createdAt + 45_000), true);
});

test('each phone gets its own ntfy topic, saved and removable one by one or all at once', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  assert.deepEqual(store.phones(U), []);
  store.add(U, valid);

  const generated = store.addPhone(U);
  assert.match(generated, /^moveyoself-[a-z0-9]{10}$/);
  assert.notEqual(store.addPhone(U, ''), generated);
  assert.equal(store.addPhone(U, '  my_phone-1 '), 'my_phone-1');
  assert.equal(store.addPhone(U, 'my_phone-1'), 'my_phone-1', 'adding twice is a no-op');
  assert.equal(createStore(dir).phones(U).length, 3);
  assert.equal(createStore(dir).list().length, 1);

  for (const bad of ['has space', 'a/b', 'x'.repeat(65), 5, {}]) {
    assert.throws(() => store.addPhone(U, bad));
  }
  assert.equal(createStore(dir).phones(U).length, 3);

  assert.equal(store.removePhone(U, 'my_phone-1'), true);
  assert.equal(store.removePhone(U, 'my_phone-1'), false);
  assert.deepEqual(createStore(dir).phones(U).includes('my_phone-1'), false);

  for (let i = store.phones(U).length; i < 10; i++) store.addPhone(U);
  assert.throws(() => store.addPhone(U), /Prea multe/);

  store.clearPhones(U);
  assert.deepEqual(createStore(dir).phones(U), []);
  assert.equal(createStore(dir).list().length, 1);
});

test('older data files load: the one shared topic carries over, broken ones are dropped', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'data.json');
  const activities = [{ id: 'a', ...valid, createdAt: 1 }];
  fs.writeFileSync(file, JSON.stringify({ activities }));
  assert.deepEqual(createStore(dir).phones(null), []);
  fs.writeFileSync(file, JSON.stringify({ activities, settings: { ntfyTopic: 'old-topic' } }));
  assert.deepEqual(createStore(dir).phones(null), ['old-topic']);
  fs.writeFileSync(file, JSON.stringify({ activities, settings: { ntfyTopic: 'bad topic' } }));
  assert.deepEqual(createStore(dir).phones(null), []);
  fs.writeFileSync(file, JSON.stringify({ activities, settings: { phones: ['a', 'bad one', 'a', 7, 'b'] } }));
  const store = createStore(dir);
  assert.deepEqual(store.phones(null), ['a', 'b']);
  assert.equal(store.list().length, 1);
});

async function startApp(t, options = {}) {
  const store = createStore(tempDir(t));
  const server = createApp({
    store,
    port: 0,
    readAsset: (name) => name,
    onReminder() {},
    sendPhone: async () => {},
    onShutdown() {},
    log() {},
    ...options,
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  // Wait for the close: a later test may mock the timers this server must clear.
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const { port } = server.address();

  // Every call carries the logged-in user's cookie, unless `as` gives another (null: none).
  let me;
  const call = (method, url, { body, headers = {}, as = me } = {}) => new Promise((resolve, reject) => {
    const all = as ? { Cookie: as, ...headers } : headers;
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: all }, async (res) => {
      let text = '';
      for await (const chunk of res) text += chunk;
      resolve({ status: res.statusCode, text, cookie: res.headers['set-cookie']?.[0] });
    });
    req.on('error', reject);
    req.end(body);
  });
  // Logs a name in and returns the cookie the browser would keep.
  const login = async (name) => {
    const res = await call('POST', '/api/login', { body: JSON.stringify({ name }), headers: json, as: null });
    assert.equal(res.status, 200, res.text);
    return res.cookie.split(';')[0];
  };
  me = await login('Adrian');
  const user = store.login('Adrian').user;
  return { store, call, port, login, cookie: me, user };
}

test('open live streams never use up all 6 connections a browser has to the server', async (t) => {
  const { port, cookie } = await startApp(t);
  // Like Chrome: at most 6 connections to one server, shared by all its tabs.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 6 });
  t.after(() => agent.destroy());
  const get = (url) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, agent, headers: { Cookie: cookie } }, resolve)
      .on('error', reject);
  });
  const streams = [];
  for (let i = 0; i < 6; i++) streams.push(await get('/api/events'));
  assert.deepEqual(streams.map((res) => res.statusCode), [200, 200, 200, 200, 200, 200]);
  const ended = streams.map((res) => new Promise((resolve) => {
    res.on('end', () => resolve(true));
    res.resume();
  }));

  const page = await Promise.race([
    get('/'),
    new Promise((resolve) => { setTimeout(resolve, 2000, null); }),
  ]);
  assert.ok(page, 'the page did not load: every connection was held by a live stream');
  assert.equal(page.statusCode, 200);
  page.resume();
  // The two oldest streams were closed for the newer ones.
  assert.deepEqual(await Promise.all(ended.slice(0, 2)), [true, true]);
});

const json = { 'Content-Type': 'application/json' };

test('HTTP API: phones activate, test and deactivate one by one or all at once', async (t) => {
  const sent = [];
  let fail = false;
  const { call } = await startApp(t, {
    async sendPhone(topic, note) {
      if (fail) throw new Error('Nu am putut trimite la ntfy (500).');
      sent.push({ topic, ...note });
    },
  });
  const add = (body, headers = json) => call('POST', '/api/phones', { body, headers });
  const sendTest = (topic) => call('POST', `/api/phones/${topic}/test`, { body: '{}', headers: json });
  const phones = async () => JSON.parse((await call('GET', '/api/state')).text).phones;

  const created = await add('{}');
  assert.equal(created.status, 201);
  const { topic } = JSON.parse(created.text);
  assert.match(topic, /^moveyoself-/);
  assert.equal(JSON.parse((await add(JSON.stringify({ topic: 'other' }))).text).topic, 'other');
  assert.deepEqual(await phones(), [topic, 'other']);
  assert.equal((await add(JSON.stringify({ topic: 'bad topic' }))).status, 400);
  assert.equal((await add('{"topic":"x"}', { 'Content-Type': 'text/plain' })).status, 415);

  assert.equal((await sendTest(topic)).status, 200);
  assert.deepEqual(sent.map((s) => s.topic), [topic]);
  assert.equal((await sendTest('unknown')).status, 404);
  fail = true;
  const failed = await sendTest(topic);
  assert.equal(failed.status, 502);
  assert.match(JSON.parse(failed.text).error, /ntfy/);

  assert.equal((await call('DELETE', `/api/phones/${topic}`)).status, 200);
  assert.equal((await call('DELETE', `/api/phones/${topic}`)).status, 404);
  assert.deepEqual(await phones(), ['other']);
  // The test client connects from 127.0.0.1, i.e. from the server PC.
  assert.equal((await call('DELETE', '/api/phones')).status, 200);
  assert.deepEqual(await phones(), []);
});

test('a reminder goes to every active phone, and one failing phone does not stop the others', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  const sent = [];
  const logged = [];
  const { store } = await startApp(t, {
    async sendPhone(topic, note) {
      if (topic === 'broken') throw new Error('offline');
      sent.push([topic, note.title]);
    },
    log: (text) => logged.push(String(text)),
  });
  const flush = () => new Promise((resolve) => { setImmediate(resolve); });
  const { id } = store.add(U, { ...valid, name: 'Apa', everySeconds: 60 });

  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(sent.length, 0, 'no phones, nothing sent');
  assert.equal(store.list()[0].owed, 1);

  store.addPhone(U, 'one');
  store.addPhone(U, 'two');
  t.mock.timers.tick(60_000);
  await flush();
  assert.deepEqual(sent, [['one', 'Apa'], ['two', 'Apa']]);

  store.addPhone(U, 'broken');
  sent.length = 0;
  t.mock.timers.tick(60_000);
  await flush();
  assert.deepEqual(sent, [['one', 'Apa'], ['two', 'Apa']]);
  assert.ok(logged.some((line) => line.includes('broken') && line.includes('offline')));
  assert.equal(store.list().find((a) => a.id === id).owed, 3);
});

test('HTTP API: create, list, delete and refuse unsafe requests', async (t) => {
  const { call, store } = await startApp(t);
  const body = JSON.stringify(valid);

  const created = await call('POST', '/api/activities', { body, headers: json });
  assert.equal(created.status, 201);
  const { id } = JSON.parse(created.text);
  const state = JSON.parse((await call('GET', '/api/state')).text);
  assert.equal(state.activities[0].id, id);
  assert.ok(state.activities[0].nextDue > state.now);
  assert.equal(state.today, dayKey(state.now));

  store.remind(id);
  assert.equal((await call('POST', `/api/activities/${id}/done`, { body: '{}', headers: json })).status, 200);
  const after = JSON.parse((await call('GET', '/api/state')).text);
  assert.deepEqual(after.activities[0].doneByDay, { [after.today]: 1 });

  const post = (url) => call('POST', url, { body: '{}', headers: json });
  assert.equal((await post(`/api/activities/${id}/pause`)).status, 200);
  const paused = JSON.parse((await call('GET', '/api/state')).text).activities[0];
  assert.equal(paused.nextDue, null);
  assert.ok(paused.pausedLeft > 0);
  assert.equal((await post(`/api/activities/${id}/resume`)).status, 200);
  const resumed = JSON.parse((await call('GET', '/api/state')).text).activities[0];
  assert.equal(resumed.pausedLeft, null);
  assert.ok(resumed.nextDue > Date.now());
  assert.equal((await post('/api/activities/missing/pause')).status, 404);
  assert.equal((await call('POST', '/api/activities/missing/done', { body: '{}', headers: json })).status, 404);
  assert.equal((await call('POST', '/api/activities', { body, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await call('POST', '/api/activities', { body: '{', headers: json })).status, 400);
  assert.equal((await call('GET', '/api/state', { headers: { Host: 'evil.example' } })).status, 403);

  const order = (text) => call('POST', '/api/activities/order', { body: text, headers: json });
  assert.equal((await order(JSON.stringify({ ids: [id] }))).status, 200);
  assert.equal((await order('null')).status, 400);
  const put = (target, text, headers = json) =>
    call('PUT', `/api/activities/${target}`, { body: text, headers });
  assert.equal((await put(id, JSON.stringify({ ...valid, everySeconds: 2700 }))).status, 200);
  assert.equal(JSON.parse((await call('GET', '/api/state')).text).activities[0].everySeconds, 2700);
  assert.equal((await put(id, '{}')).status, 400);
  assert.equal((await put('missing', body)).status, 404);
  assert.equal((await put(id, body, { 'Content-Type': 'text/plain' })).status, 415);

  assert.equal((await call('DELETE', `/api/activities/${id}`)).status, 200);
  assert.equal((await call('DELETE', `/api/activities/${id}`)).status, 404);
});

test('a name finds its user whatever the case, spaces or accents, and is never taken twice', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const first = store.login('  Mama ');
  assert.equal(first.created, true);
  assert.equal(first.user.name, 'Mama');
  for (const same of ['mama', 'MAMA', 'Mamă', ' mama  ']) {
    const again = store.login(same);
    assert.equal(again.created, false);
    assert.equal(again.user.id, first.user.id);
  }
  assert.notEqual(store.login('Tata').user.id, first.user.id);
  for (const bad of ['', '   ', 'x'.repeat(31), 5, null]) assert.throws(() => store.login(bad), /numele/);
  // Saved: after a restart the same name is the same user.
  const restarted = createStore(dir);
  assert.equal(restarted.login('MAMA').user.id, first.user.id);
  assert.equal(restarted.userById(first.user.id).name, 'Mama');
  assert.equal(restarted.userById('nobody'), null);
});

test('cards and phones from before users existed go to the first user only', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    activities: [{ id: 'a', ...valid, createdAt: 1 }, { id: 'b', ...valid, createdAt: 1 }],
    settings: { phones: ['old-phone'] },
  }));
  const store = createStore(dir);
  assert.deepEqual(store.list().map((a) => a.userId), [null, null]);
  const { user: adrian } = store.login('Adrian');
  const { user: mama } = store.login('Mama');
  const restarted = createStore(dir);
  assert.deepEqual(restarted.list(adrian.id).map((a) => a.id), ['a', 'b']);
  assert.deepEqual(restarted.phones(adrian.id), ['old-phone']);
  assert.deepEqual(restarted.list(mama.id), []);
  assert.deepEqual(restarted.phones(mama.id), []);
});

test('a user sees and changes only their own cards and phones', (t) => {
  const store = createStore(tempDir(t));
  const a = store.login('Adrian').user.id;
  const b = store.login('Mama').user.id;
  const { id } = store.add(a, valid);
  store.remind(id);
  assert.deepEqual(store.list(b), []);
  assert.equal(store.update(b, id, { ...valid, name: 'x' }), false);
  assert.equal(store.pause(b, id), false);
  assert.equal(store.resume(b, id), false);
  assert.equal(store.done(b, id), false);
  assert.equal(store.remove(b, id), false);
  store.reorder(b, [id]);
  assert.equal(store.list(a)[0].name, valid.name);
  assert.equal(store.list(a)[0].owed, 1);

  store.addPhone(a, 'adrian-phone');
  store.addPhone(b, 'mama-phone');
  assert.equal(store.removePhone(b, 'adrian-phone'), false);
  store.clearPhones(b);
  assert.deepEqual(store.phones(a), ['adrian-phone']);
  // A topic typed by another user moves to them.
  store.addPhone(b, 'adrian-phone');
  assert.deepEqual(store.phones(a), []);
  assert.deepEqual(store.phones(b), ['adrian-phone']);
});

test('HTTP API: no name, no cards; the cookie keeps the user; logout forgets it', async (t) => {
  const { call, login, cookie } = await startApp(t);
  for (const as of [null, 'myass_user=unknown']) {
    const res = await call('GET', '/api/state', { as });
    assert.equal(res.status, 401);
    assert.equal(JSON.parse(res.text).login, true);
    assert.equal((await call('GET', '/api/events', { as })).status, 401);
    assert.equal((await call('POST', '/api/activities', { body: JSON.stringify(valid), headers: json, as })).status, 401);
  }
  assert.equal((await call('GET', '/api/ping', { as: null })).status, 200);
  assert.equal((await call('GET', '/', { as: null })).status, 200);

  assert.match(cookie, /^myass_user=[\w-]+$/);
  const state = JSON.parse((await call('GET', '/api/state')).text);
  assert.equal(state.user.name, 'Adrian');
  // The same name from another device (or after deleting cookies) is the same user.
  assert.equal(await login('adrian'), cookie);
  const created = await call('POST', '/api/login', { body: '{"name":"Mama"}', headers: json, as: null });
  assert.equal(JSON.parse(created.text).created, true);
  assert.match(created.cookie, /HttpOnly/);
  assert.match(created.cookie, /SameSite=Strict/);
  assert.equal((await call('POST', '/api/login', { body: '{"name":""}', headers: json, as: null })).status, 400);
  assert.equal((await call('POST', '/api/login', { body: '{"name":"x"}', headers: {}, as: null })).status, 415);

  const out = await call('POST', '/api/logout', { body: '{}', headers: json });
  assert.match(out.cookie, /^myass_user=;.*Max-Age=0/);
});

test('HTTP API: one user never sees or changes another user\'s cards or phones', async (t) => {
  const { call, login } = await startApp(t);
  const mama = await login('Mama');
  const created = await call('POST', '/api/activities', { body: JSON.stringify(valid), headers: json });
  const { id } = JSON.parse(created.text);
  await call('POST', '/api/phones', { body: '{"topic":"adrian-phone"}', headers: json });

  const theirs = JSON.parse((await call('GET', '/api/state', { as: mama })).text);
  assert.equal(theirs.user.name, 'Mama');
  assert.deepEqual(theirs.activities, []);
  assert.deepEqual(theirs.phones, []);
  const as = mama;
  const post = (url) => call('POST', url, { body: '{}', headers: json, as });
  assert.equal((await post(`/api/activities/${id}/pause`)).status, 404);
  assert.equal((await post(`/api/activities/${id}/done`)).status, 404);
  assert.equal((await call('PUT', `/api/activities/${id}`, { body: JSON.stringify(valid), headers: json, as })).status, 404);
  assert.equal((await call('DELETE', `/api/activities/${id}`, { as })).status, 404);
  assert.equal((await call('DELETE', '/api/phones/adrian-phone', { as })).status, 404);
  assert.equal((await post('/api/phones/adrian-phone/test')).status, 404);
  // "All my phones" from the server PC switches off only Mama's.
  assert.equal((await call('DELETE', '/api/phones', { as })).status, 200);

  const mine = JSON.parse((await call('GET', '/api/state')).text);
  assert.deepEqual(mine.activities.map((a) => a.id), [id]);
  assert.deepEqual(mine.phones, ['adrian-phone']);
});

test('a reminder goes only to its owner: their phones, and the PC pop-up only if they use the PC', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  const sent = [];
  const popups = [];
  const { store, user: adrian } = await startApp(t, {
    async sendPhone(topic, note) { sent.push([topic, note.title]); },
    onReminder: (activity) => popups.push(activity.name),
  });
  const flush = () => new Promise((resolve) => { setImmediate(resolve); });
  const mama = store.login('Mama').user;
  store.setPcUser(adrian.id);
  store.addPhone(adrian.id, 'adrian-phone');
  store.addPhone(mama.id, 'mama-phone');
  store.add(adrian.id, { ...valid, name: 'Flotari', everySeconds: 60 });
  store.add(mama.id, { ...valid, name: 'Apa', everySeconds: 90 });

  t.mock.timers.tick(60_000);
  await flush();
  assert.deepEqual(sent, [['adrian-phone', 'Flotari']]);
  assert.deepEqual(popups, ['Flotari']);

  sent.length = 0;
  t.mock.timers.tick(30_000);
  await flush();
  assert.deepEqual(sent, [['mama-phone', 'Apa']]);
  assert.deepEqual(popups, ['Flotari'], 'Mama does not use the PC: no pop-up there');
});

test('restart puts the timer back to the full frequency and changes nothing else', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const MIN = 60_000;
  const { id, createdAt } = store.add(U, valid); // every 30 minutes, "Mereu"
  const card = () => createStore(dir).list()[0];
  store.remind(id);
  store.done(U, id, createdAt + 31 * MIN);
  store.remind(id);

  // Running: the next reminder is one round from the restart.
  const at = createdAt + 50 * MIN;
  assert.equal(store.restart(U, id, at), true);
  assert.equal(nextDue(card(), at), at + 30 * MIN);
  assert.equal(nextDue(card(), at + 30 * MIN), at + 60 * MIN);
  assert.equal(card().owed, 1);
  assert.equal(Object.values(card().doneByDay)[0], 1);

  // Paused: it stays paused, with one full round left for when it plays again.
  store.pause(U, id, at + 10 * MIN);
  assert.equal(card().pausedLeft, 20 * MIN);
  store.restart(U, id, at + 15 * MIN);
  assert.equal(card().pausedLeft, 30 * MIN);
  store.resume(U, id, at + 100 * MIN);
  assert.equal(nextDue(card(), at + 100 * MIN), at + 130 * MIN);

  assert.equal(store.restart('someone-else', id), false);
  assert.equal(store.restart(U, 'missing'), false);
});

test('restart on a card with hours counts one round from now, inside the hours', (t) => {
  const store = createStore(tempDir(t));
  const { id } = store.add(U, { ...valid, window: { from: '09:00', to: '17:00' } });
  const at = (hour, minute) => new Date(2026, 11, 4, hour, minute).getTime();
  store.restart(U, id, at(10, 10));
  assert.equal(nextDue(store.list()[0], at(10, 10)), at(10, 40));
  // Too close to the end: the next round is in tomorrow's hours, as usual.
  store.restart(U, id, at(16, 50));
  assert.equal(nextDue(store.list()[0], at(16, 50)), new Date(2026, 11, 5, 9, 30).getTime());
});

test('HTTP API: restart works on your own cards only', async (t) => {
  const { call, login } = await startApp(t);
  const { id } = JSON.parse((await call('POST', '/api/activities', { body: JSON.stringify(valid), headers: json })).text);
  const restart = (target, as) => call('POST', `/api/activities/${target}/restart`, { body: '{}', headers: json, as });
  assert.equal((await restart(id)).status, 200);
  assert.equal((await restart('missing')).status, 404);
  assert.equal((await restart(id, await login('Mama'))).status, 404);
});

test('a paused card folds and stays folded after a restart; playing it opens it again', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const { id } = store.add(U, valid);
  const card = () => createStore(dir).list()[0];
  assert.equal(card().collapsed, false);
  assert.throws(() => store.collapse(U, id), /pauza/);

  store.pause(U, id);
  assert.equal(store.collapse(U, id), true);
  assert.equal(card().collapsed, true);
  // Editing and restarting keep it folded.
  store.update(U, id, { ...valid, name: 'Apa' });
  store.restart(U, id);
  assert.equal(card().collapsed, true);
  assert.equal(store.expand(U, id), true);
  assert.equal(card().collapsed, false);

  store.collapse(U, id);
  store.resume(U, id);
  assert.equal(card().collapsed, false);
  assert.equal(card().pausedLeft, null);

  assert.equal(store.collapse('someone-else', id), false);
  assert.equal(store.expand(U, 'missing'), false);
});

test('a card that starts later waits, folds, cannot pause or restart, and runs once started', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const now = Date.now();
  const card = () => createStore(dir).list()[0];
  assert.throws(() => store.add(U, { ...valid, startsAt: now - 1000 }, now), /trecut/);
  assert.throws(() => store.add(U, { ...valid, startsAt: now + 400 * 86_400_000 }, now), /un an/);
  assert.throws(() => store.add(U, { ...valid, startsAt: 'maine' }, now), /invalide/);

  const startsAt = now + 3_600_000;
  const { id } = store.add(U, { ...valid, startsAt }, now);
  assert.equal(card().startsAt, startsAt);
  assert.throws(() => store.pause(U, id), /inceput/);
  assert.throws(() => store.restart(U, id), /inceput/);
  assert.equal(store.collapse(U, id), true);
  assert.equal(card().collapsed, true);
  // Editing keeps its start, even once it is about to pass.
  store.update(U, id, { ...valid, name: 'Skincare', startsAt }, startsAt + 10);
  assert.equal(card().startsAt, startsAt);
  assert.equal(card().collapsed, true);

  // The start comes: it runs from there, unfolded.
  assert.equal(store.start(id), true);
  assert.equal(card().startsAt, null);
  assert.equal(card().anchor, startsAt);
  assert.equal(card().collapsed, false);
  assert.equal(nextDue(card(), startsAt + 1), startsAt + 1_800_000);
  assert.equal(store.start(id), false);
});

test('editing sets a new start, which unpauses the card; "acum" starts it right away', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const now = Date.now();
  const { id } = store.add(U, valid, now);
  const card = () => createStore(dir).list()[0];
  store.pause(U, id, now);
  const startsAt = now + 86_400_000;
  store.update(U, id, { ...valid, startsAt }, now);
  assert.equal(card().pausedLeft, null);
  assert.equal(card().startsAt, startsAt);
  assert.equal(nextDue(card(), now), startsAt);

  store.update(U, id, { ...valid, startsAt: null }, now + 5000);
  assert.equal(card().startsAt, null);
  assert.equal(nextDue(card(), now + 5000), now + 5000 + 1_800_000);
});

test('HTTP API: fold and unfold your own paused cards only', async (t) => {
  const { call, login } = await startApp(t);
  const { id } = JSON.parse((await call('POST', '/api/activities', { body: JSON.stringify(valid), headers: json })).text);
  const post = (action, as) => call('POST', `/api/activities/${id}/${action}`, { body: '{}', headers: json, as });
  assert.equal((await post('collapse')).status, 400);
  await post('pause');
  assert.equal((await post('collapse')).status, 200);
  assert.equal(JSON.parse((await call('GET', '/api/state')).text).activities[0].collapsed, true);
  assert.equal((await post('expand', await login('Mama'))).status, 404);
  assert.equal((await post('expand')).status, 200);
  assert.equal(JSON.parse((await call('GET', '/api/state')).text).activities[0].collapsed, false);
});
