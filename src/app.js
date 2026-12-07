'use strict';

const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const { nextDue, isDue } = require('./schedule');
const { ValidationError, dayKey } = require('./store');

const TICK = 1000;
const MAX_BODY = 10_000;
// A browser opens at most 6 connections to one server, and each live stream holds one
// for good. Past this many streams from one device the oldest is closed, so its pages
// and buttons always have a free connection left.
const MAX_STREAMS = 4;
const FILES = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/time-field.js': ['time-field.js', 'text/javascript'],
};

// Rejecting unknown names stops other websites reaching the app via DNS rebinding.
function allowedHost(header) {
  let host;
  try {
    host = new URL(`http://${header}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return false;
  }
  const pc = os.hostname().toLowerCase();
  return net.isIP(host) !== 0
    || ['localhost', pc, `${pc}.local`, `${pc}.lan`, `${pc}.home`].includes(host);
}

function lanLinks(port) {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
  return [os.hostname(), ...ips].map((host) => `http://${host}:${port}`);
}

const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// The browser keeps who it is in a cookie: the user's id, never asked again until deleted.
const COOKIE = 'myass_user';
const COOKIE_AGE = 10 * 365 * 86_400; // seconds
const userCookie = (id, age = COOKIE_AGE) =>
  `${COOKIE}=${id}; Path=/; Max-Age=${age}; SameSite=Strict; HttpOnly`;

function readCookie(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return null;
}

async function readJson(req) {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new ValidationError('Prea multe date.');
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new ValidationError('Date invalide.');
  }
}

function createApp({ store, port, readAsset, onReminder, sendPhone, onShutdown, log }) {
  // live stream -> { device: its address, userId: whose page it is }, oldest first
  const clients = new Map();

  // What one user's page shows: only their own cards and phones.
  const state = (user) => {
    const now = Date.now();
    return {
      now,
      today: dayKey(now), // pages count Hell Yeahs by the server's calendar, not their own
      links: lanLinks(port),
      user: { name: user.name },
      phones: store.phones(user.id),
      activities: store.list(user.id).map((a) => ({
        ...a, nextDue: a.pausedLeft === null ? nextDue(a, now) : null,
      })),
    };
  };
  // Tapping the phone notification opens the app; phones rarely resolve the PC's name.
  const phoneLink = () => lanLinks(port).find((link) => net.isIP(new URL(link).hostname));
  const message = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  // Sends to the open pages of one user only.
  const sendTo = (userId, event, data) => {
    for (const [res, client] of clients) {
      if (client.userId === userId) res.write(message(event, data));
    }
  };
  const sendState = (user) => sendTo(user.id, 'state', state(user));
  // Every open page gets its own user's state.
  const refreshAll = () => {
    for (const [res, { userId }] of clients) {
      const user = store.userById(userId);
      if (user) res.write(message('state', state(user)));
    }
  };

  // The user this browser said it is, or null. A browser on the server PC makes its user
  // the one the Windows pop-ups are for.
  function currentUser(req) {
    const user = store.userById(readCookie(req));
    if (user && isLocal(req)) store.setPcUser(user.id);
    return user;
  }

  function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    if (!allowedHost(req.headers.host)) return json(res, 403, { error: 'Adresa nepermisa.' });

    const url = req.url.split('?')[0];
    const route = `${req.method} ${url}`;

    if (req.method === 'GET' && Object.hasOwn(FILES, url)) {
      const [file, type] = FILES[url];
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      return res.end(readAsset(file));
    }
    if (route === 'GET /api/ping') return json(res, 200, { app: 'MoveYoSelf' });

    // A JSON content type forces a CORS preflight, so other sites cannot post here.
    if (['POST', 'PUT'].includes(req.method)
      && !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      return json(res, 415, { error: 'Trimite JSON.' });
    }
    if (route === 'POST /api/shutdown') {
      if (!isLocal(req)) return json(res, 403, { error: 'Doar de pe acest PC.' });
      json(res, 200, { ok: true });
      return onShutdown();
    }
    // No password: a name is enough, and the same name always opens the same cards.
    if (route === 'POST /api/login') {
      const { user, created } = store.login((await readJson(req))?.name);
      if (isLocal(req)) store.setPcUser(user.id);
      res.setHeader('Set-Cookie', userCookie(user.id));
      return json(res, 200, { name: user.name, created });
    }
    if (route === 'POST /api/logout') {
      res.setHeader('Set-Cookie', userCookie('', 0));
      return json(res, 200, { ok: true });
    }

    const user = currentUser(req);
    if (!user) return json(res, 401, { error: 'Cum te cheama?', login: true });

    if (route === 'GET /api/state') return json(res, 200, state(user));
    if (route === 'GET /api/events') {
      const device = req.socket.remoteAddress;
      const theirs = [...clients].filter(([, c]) => c.device === device).map(([stream]) => stream);
      for (const old of theirs.slice(0, Math.max(0, theirs.length - MAX_STREAMS + 1))) {
        clients.delete(old);
        old.end();
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(message('state', state(user)));
      clients.set(res, { device, userId: user.id });
      res.on('close', () => clients.delete(res));
      return undefined;
    }

    if (route === 'POST /api/activities') {
      const activity = store.add(user.id, await readJson(req));
      sendState(user);
      return json(res, 201, activity);
    }
    if (route === 'POST /api/phones') {
      const topic = store.addPhone(user.id, (await readJson(req))?.topic);
      // A topic may have moved from another user: their list changed too.
      refreshAll();
      return json(res, 201, { topic });
    }
    if (route === 'DELETE /api/phones') {
      if (!isLocal(req)) return json(res, 403, { error: 'Doar de pe acest PC.' });
      store.clearPhones(user.id);
      sendState(user);
      return json(res, 200, { ok: true });
    }
    const phone = /^DELETE \/api\/phones\/([\w-]+)$/.exec(route);
    if (phone) {
      if (!store.removePhone(user.id, phone[1])) return json(res, 404, { error: 'Nu exista.' });
      sendState(user);
      return json(res, 200, { ok: true });
    }
    const test = /^POST \/api\/phones\/([\w-]+)\/test$/.exec(route);
    if (test) {
      const topic = test[1];
      if (!store.phones(user.id).includes(topic)) return json(res, 404, { error: 'Telefonul nu e activ.' });
      try {
        await sendPhone(topic, {
          title: 'MoveYoSelf',
          message: 'Test reusit! Notificarile ajung pe telefon.',
          click: phoneLink(),
        });
      } catch (err) {
        return json(res, 502, { error: err.message });
      }
      return json(res, 200, { ok: true });
    }
    if (route === 'POST /api/activities/order') {
      store.reorder(user.id, (await readJson(req))?.ids);
      sendState(user);
      return json(res, 200, state(user));
    }
    const toggle = /^POST \/api\/activities\/([\w-]+)\/(pause|resume|restart|collapse|expand)$/.exec(route);
    if (toggle) {
      // Send anything due this very second before the card freezes or starts over.
      if (['pause', 'restart'].includes(toggle[2])) tick();
      if (!store[toggle[2]](user.id, toggle[1])) return json(res, 404, { error: 'Nu exista.' });
      sendState(user);
      return json(res, 200, { ok: true });
    }
    // Hell Yeah (done) or Hell Nah (nah): either takes one reminder away.
    const done = /^POST \/api\/activities\/([\w-]+)\/(done|nah)$/.exec(route);
    if (done) {
      if (!store[done[2]](user.id, done[1])) return json(res, 404, { error: 'Nu exista.' });
      sendState(user);
      return json(res, 200, { ok: true });
    }
    const edit = /^PUT \/api\/activities\/([\w-]+)$/.exec(route);
    if (edit) {
      const input = await readJson(req);
      // Send anything due this very second before its schedule changes.
      tick();
      if (!store.update(user.id, edit[1], input)) return json(res, 404, { error: 'Nu exista.' });
      sendState(user);
      return json(res, 200, { ok: true });
    }
    const match = /^DELETE \/api\/activities\/([\w-]+)$/.exec(route);
    if (match) {
      if (!store.remove(user.id, match[1])) return json(res, 404, { error: 'Nu exista.' });
      sendState(user);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Nu exista.' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const invalid = err instanceof ValidationError;
      if (!invalid) log(err);
      if (res.headersSent) return res.destroy();
      return json(res, invalid ? 400 : 500, {
        error: invalid ? err.message : 'Ceva nu a mers. Incearca din nou.',
      });
    });
  });

  let lastCheck = Date.now();
  let timers = [];
  function tick() {
    const now = Date.now();
    const due = store.list().filter((a) => isDue(a, lastCheck, now));
    lastCheck = now;
    // Cards whose start came run like any other from now on.
    const started = store.list().filter((a) => a.startsAt !== null && a.startsAt <= now);
    for (const activity of started) {
      try {
        store.start(activity.id);
      } catch (err) {
        log(err);
      }
    }
    for (const activity of due) {
      try {
        store.remind(activity.id);
      } catch (err) {
        // A failed save must not stop the reminder itself.
        log(err);
      }
      // Only the card's owner hears it: their pages, their phones, and the PC if it is theirs.
      sendTo(activity.userId, 'reminder', { id: activity.id });
      if (activity.userId !== null && activity.userId === store.pcUser()) onReminder(activity);
      // Not awaited: a slow or failed phone must not hold up the others.
      for (const topic of store.phonesFor(activity)) {
        Promise.resolve()
          .then(() => sendPhone(topic, {
            title: activity.name, message: 'E timpul! Misca-te!', click: phoneLink(),
          }))
          .catch((err) => log(`Notificare telefon esuata (${topic}): ${err.message}`));
      }
    }
    for (const userId of new Set([...due, ...started].map((a) => a.userId))) {
      const owner = store.userById(userId);
      if (owner) sendState(owner);
    }
  }

  server.on('listening', () => {
    lastCheck = Date.now();
    timers = [
      setInterval(tick, TICK),
      setInterval(refreshAll, 30_000),
    ];
  });
  server.on('close', () => timers.forEach(clearInterval));
  return server;
}

module.exports = { createApp };
