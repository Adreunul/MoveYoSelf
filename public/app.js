'use strict';

const $ = (id) => document.getElementById(id);
const wizard = $('wizard');
const steps = [...wizard.querySelectorAll('[data-step]')];
const rang = new Set(); // cards whose reminder just fired: animate them once
const openTallies = new Set(); // cards whose Hell Yeah history is shown
let state = { activities: [], links: [] };
let clockOffset = 0;
let step = 0;
let arranging = false; // a card is being dragged, or its new place is being saved
let editing = null; // { id, original, draft } while a saved card is being edited

// --- Saved cards ---

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

const describeHours = (hours) => (hours ? `Zilnic ${hours.from} - ${hours.to}` : 'Mereu');
const pad2 = (n) => String(n).padStart(2, '0');
const DAY_MS = 86_400_000;
// A date as the date field writes it: 2026-12-05.
const dayValue = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

// When a card starts: "acum", "azi la 18:00", "maine la 00:00", "vin. 12 dec. la 07:30".
function describeStart(ms) {
  if (ms === null || ms === undefined) return 'acum';
  const at = new Date(ms);
  const today = new Date(Date.now() + clockOffset);
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(at) - midnight(today)) / DAY_MS);
  const day = { 0: 'azi', 1: 'maine' }[days]
    ?? at.toLocaleDateString('ro-RO', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day} la ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

// Whole minutes as hours: 92 min "1h32", 2000 min "1z 9h20", whole days "2 zile".
function hoursText(seconds) {
  const minutes = Math.floor(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const rest = minutes % 1440;
  if (days && !rest) return days === 1 ? '1 zi' : `${days} zile`;
  const hours = `${Math.floor(rest / 60)}h${pad2(rest % 60)}`;
  return days ? `${days}z ${hours}` : hours;
}

function describeEvery(seconds) {
  if (seconds === 86_400) return 'la fiecare zi';
  if (seconds >= 3600) return `la fiecare ${hoursText(seconds)}`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!rest) return `la fiecare ${minutes} min`;
  return minutes ? `la fiecare ${minutes} min ${rest} s` : `la fiecare ${rest} s`;
}

function describeSkips(skips) {
  if (skips === 1) return 'Ai 1 skip';
  const rest = skips % 100;
  return `Ai ${skips} ${rest === 0 || rest >= 20 ? 'de ' : ''}skip-uri`;
}

// Hell Yeah pays off one reminder and counts it; Hell Nah (can't do it now) only takes
// one away, so it is not counted for the day.
function createDoneButton(activity) {
  const reveal = element('div', 'reveal', '');
  const inner = element('div', '', '');
  const answer = (className, text, action) => {
    const button = element('button', className, text);
    button.type = 'button';
    button.dataset.id = activity.id;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await request('POST', `/api/activities/${activity.id}/${action}`, {});
      } catch (err) {
        button.disabled = false;
        showError(err.message);
      }
    });
    return button;
  };
  inner.append(answer('done', 'Hell Yeah', 'done'), answer('nah', 'Hell Nah', 'nah'));
  reveal.append(inner);
  return reveal;
}

// --- Hell Yeahs per day, by the server's calendar ---

const describeToday = (count) => `Azi: ${count ? `${count} Hell Yeah` : 'niciun Hell Yeah'}`;

// The `count` days ending with `today` (YYYY-MM-DD), newest first.
function lastDays(today, count) {
  const [y, m, d] = today.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(y, m - 1, d - i);
    return {
      key: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
      label: date.toLocaleDateString('ro-RO', { weekday: 'short', day: 'numeric', month: 'short' }),
    };
  });
}

function createTally(activity) {
  const counts = activity.doneByDay ?? {};
  const open = openTallies.has(activity.id);
  const button = element('button', 'tally', describeToday(counts[state.today] ?? 0));
  button.type = 'button';
  button.dataset.id = activity.id;
  button.setAttribute('aria-expanded', String(open));
  const chevron = element('span', 'chevron', '');
  chevron.setAttribute('aria-hidden', 'true');
  button.append(chevron);
  button.addEventListener('click', () => {
    if (open) openTallies.delete(activity.id);
    else openTallies.add(activity.id);
    renderActivities();
  });
  if (!open) return [button];

  const history = element('ul', 'history', '');
  history.append(...lastDays(state.today, 7).map(({ key, label }) => {
    const row = element('li', key === state.today ? 'today' : '', '');
    row.append(element('span', '', label), element('span', '', String(counts[key] ?? 0)));
    return row;
  }));
  return [button, history];
}

// Time left as mm:ss, h:mm:ss from an hour, 2z 03:12:00 from a day.
function formatLeft(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor(total / 3600) % 24;
  const clock = `${pad2(Math.floor(total / 60) % 60)}:${pad2(total % 60)}`;
  if (days) return `${days}z ${pad2(hours)}:${clock}`;
  return `${hours ? `${hours}:` : ''}${clock}`;
}

function updateCountdowns() {
  const now = Date.now() + clockOffset;
  for (const node of document.querySelectorAll('.countdown')) {
    const left = Number(node.dataset.due) - now;
    node.querySelector('.value').textContent = formatLeft(left);
    const restart = node.parentElement.querySelector('.restart');
    if (restart) restart.disabled = isFull(left, restart);
  }
}

// Nothing to restart: the timer is already at its full frequency, or the card is waiting
// for its hours to start (more than one round left).
const isFull = (left, button) => left >= Number(button.dataset.every) - 1000;

// Starts the timer over from the full frequency; skips and Hell Yeahs stay.
function createRestartButton(activity, paused) {
  const button = element('button', 'restart', '↻︎');
  button.type = 'button';
  button.dataset.id = activity.id;
  button.dataset.every = activity.everySeconds * 1000;
  button.setAttribute('aria-label', `Reporneste cronometrul pentru ${activity.name}`);
  if (paused) button.disabled = isFull(activity.pausedLeft, button);
  button.addEventListener('click', () => askRestart(activity, button.closest('.timer')));
  return button;
}

// A tap on restart only asks: the timer's frame splits into × (keep the timer) and ↻ (restart).
// Left alone, it goes back after a few seconds, so a stray tap changes nothing.
const RESTART_ASK = 3000;
let askingRestart = null; // { timer, timeout } while one card asks

function askRestart(activity, timer) {
  closeRestart();
  const choice = element('div', 'choice', '');
  const cancel = element('button', 'cancel', '×');
  cancel.type = 'button';
  cancel.setAttribute('aria-label', 'Nu, lasa cronometrul');
  const confirmButton = element('button', 'confirm', '↻︎');
  confirmButton.type = 'button';
  confirmButton.setAttribute('aria-label', `Da, reporneste cronometrul pentru ${activity.name}`);
  choice.append(cancel, confirmButton);
  timer.append(choice);
  timer.classList.add('asking');
  askingRestart = { timer, timeout: setTimeout(closeRestart, RESTART_ASK) };

  cancel.addEventListener('click', () => {
    closeRestart();
    timer.querySelector('.restart').focus();
  });
  confirmButton.addEventListener('click', async () => {
    clearTimeout(askingRestart?.timeout);
    cancel.disabled = true;
    confirmButton.disabled = true;
    try {
      await request('POST', `/api/activities/${activity.id}/restart`, {});
    } catch (err) {
      showError(err.message);
    } finally {
      closeRestart();
    }
  });
  choice.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    closeRestart();
    timer.querySelector('.restart').focus();
  });
  // The safe choice gets the focus, so a second Enter does not restart.
  cancel.focus({ preventScroll: true });
}

function closeRestart() {
  if (!askingRestart) return;
  const { timer, timeout } = askingRestart;
  askingRestart = null;
  clearTimeout(timeout);
  timer.querySelector('.choice')?.remove();
  timer.classList.remove('asking', 'back');
  void timer.offsetWidth; // restart the fade-in even if it ran before
  timer.classList.add('back');
}

// The time left, beside the pause button: ticking, or frozen while paused.
// Screen readers also get the words the eye reads from the card's colour.
function createTimeLeft(activity, paused) {
  const node = element('p', `left ${paused ? 'frozen' : 'countdown'}`, '');
  node.append(
    element('span', 'sr-only', paused ? 'Pe pauza, ramas ' : 'Urmeaza in '),
    element('span', 'value', paused ? formatLeft(activity.pausedLeft) : ''),
  );
  if (!paused) node.dataset.due = activity.nextDue;
  return node;
}

// A card that starts later: its frame holds only the time left until the start.
function createStartTimer(activity) {
  const timer = element('div', 'timer', '');
  const node = element('p', 'left countdown', '');
  node.append(element('span', 'sr-only', 'Incepe in '), element('span', 'value', ''));
  node.dataset.due = activity.startsAt;
  timer.append(node);
  return timer;
}

function createPauseButton(activity) {
  const paused = Number.isFinite(activity.pausedLeft);
  // The icon is drawn in CSS: Android shows the pause character as a yellow emoji.
  const button = element('button', 'pause', '');
  button.type = 'button';
  button.dataset.id = activity.id;
  button.setAttribute('aria-label', `${paused ? 'Porneste' : 'Pune pe pauza'} ${activity.name}`);
  button.setAttribute('aria-pressed', String(paused));
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await request('POST', `/api/activities/${activity.id}/${paused ? 'resume' : 'pause'}`, {});
    } catch (err) {
      button.disabled = false;
      showError(err.message);
    }
  });
  return button;
}

// Folds a paused card down to its name, or opens it again. Saved, like the order.
function createFoldButton(activity) {
  const { collapsed } = activity;
  const button = element('button', 'fold', '');
  button.type = 'button';
  button.dataset.id = activity.id;
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', `${collapsed ? 'Deschide' : 'Strange'} ${activity.name}`);
  button.append(element('span', 'chevron', ''));
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await request('POST', `/api/activities/${activity.id}/${collapsed ? 'expand' : 'collapse'}`, {});
    } catch (err) {
      button.disabled = false;
      showError(err.message);
    }
  });
  return button;
}

// --- A new card slides out from under the create card ---

let knownIds = null; // the cards drawn so far; null until the first drawing
const SLIDE = { duration: 500, easing: 'cubic-bezier(.2, .8, .2, 1)' };

// The new card starts hidden behind the create card (the create card is drawn above the
// list) and slides down to its place; the cards below slide down to make room.
function slideIn(fresh, before) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const wizardBottom = wizard.getBoundingClientRect().bottom;
  for (const card of $('activities').children) {
    const box = card.getBoundingClientRect();
    if (fresh.includes(card.dataset.card)) {
      card.animate([
        { transform: `translateY(${wizardBottom - box.bottom}px)`, opacity: 0 },
        { opacity: 1, offset: 0.25 },
        { transform: 'none', opacity: 1 },
      ], SLIDE);
    } else if (before.has(card.dataset.card)) {
      const moved = before.get(card.dataset.card) - box.top;
      if (moved) card.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], SLIDE);
    }
  }
}

// --- Order of the cards ---

function swapWith(card, other, up) {
  const before = other.offsetTop;
  // Move the other card: moving the dragged one would end the drag.
  if (up) card.after(other);
  else card.before(other);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    other.animate([{ transform: `translateY(${before - other.offsetTop}px)` }, {}], 150);
  }
}

const shownIds = () => [...$('activities').children].map((card) => card.dataset.card);

async function saveOrder() {
  try {
    // The page shows the newest card first, the server stores it last.
    applyState(await request('POST', '/api/activities/order', { ids: shownIds().reverse() }));
  } catch (err) {
    showError(err.message);
  } finally {
    arranging = false;
    renderActivities();
  }
}

function startDrag(event, card, grip) {
  if (arranging || event.button !== 0) return;
  arranging = true;
  const list = $('activities');
  const original = shownIds().join();
  const grabbedAt = event.clientY + scrollY - card.offsetTop;
  let pointerY = event.clientY;
  let frame;
  grip.setPointerCapture(event.pointerId);
  card.classList.remove('rang');
  card.classList.add('dragging');
  list.classList.add('arranging'); // the others step back while one is lifted

  function place() {
    const lowest = list.offsetTop + list.offsetHeight - card.offsetHeight;
    const top = Math.max(list.offsetTop, Math.min(lowest, pointerY + scrollY - grabbedAt));
    const middle = (other) => other.offsetTop + other.offsetHeight / 2;
    for (let other; (other = card.previousElementSibling) && top < middle(other);) {
      swapWith(card, other, true);
    }
    for (let other; (other = card.nextElementSibling) && top + card.offsetHeight > middle(other);) {
      swapWith(card, other, false);
    }
    card.style.transform = `translateY(${top - card.offsetTop}px)`;
  }
  // Runs every frame so that holding a card near the screen edge keeps scrolling.
  function follow() {
    if (pointerY < 60) scrollBy(0, -8);
    else if (pointerY > innerHeight - 60) scrollBy(0, 8);
    place();
    frame = requestAnimationFrame(follow);
  }
  function move(next) {
    if (next.pointerId === event.pointerId) pointerY = next.clientY;
  }
  function end(last) {
    if (last.pointerId !== event.pointerId) return;
    cancelAnimationFrame(frame);
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', end);
    grip.removeEventListener('pointercancel', end);
    if (last.type === 'pointerup') {
      pointerY = last.clientY;
      place();
    }
    card.classList.remove('dragging');
    list.classList.remove('arranging');
    card.style.transform = '';
    // Let go means let go: the dots keep no focus, so the redraw does not highlight them again.
    grip.blur();
    if (last.type === 'pointerup' && shownIds().join() !== original) {
      saveOrder();
    } else {
      arranging = false;
      renderActivities();
    }
  }
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  frame = requestAnimationFrame(follow);
}

function createGrip(activity, card) {
  const grip = element('button', 'grip', '');
  grip.dataset.id = activity.id;
  grip.setAttribute('aria-label', `Muta ${activity.name} (trage, sau sageata sus / jos)`);
  grip.addEventListener('pointerdown', (event) => startDrag(event, card, grip));
  grip.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const up = event.key === 'ArrowUp';
    const other = up ? card.previousElementSibling : card.nextElementSibling;
    if (arranging || !other) return;
    arranging = true;
    swapWith(card, other, up);
    saveOrder();
  });
  return grip;
}

function renderActivities() {
  // Redrawing would drop the card being dragged; this runs again when the move ends.
  if (arranging) return;
  const active = document.activeElement;
  const focused = active?.dataset.id;
  const focusedKind = ['grip', 'tally', 'pause', 'fold', 'nah'].find((kind) => active?.classList.contains(kind)) ?? 'done';
  for (const id of openTallies) {
    if (!state.activities.some((a) => a.id === id)) openTallies.delete(id);
  }
  const shown = state.activities.filter((a) => a.id !== editing?.id);
  // Where each card was, and which cards are new since the last drawing (none on the first).
  const before = new Map([...$('activities').children]
    .map((card) => [card.dataset.card, card.getBoundingClientRect().top]));
  const fresh = knownIds ? state.activities.filter((a) => !knownIds.has(a.id)).map((a) => a.id) : [];
  knownIds = new Set(state.activities.map((a) => a.id));
  $('activities').replaceChildren(...shown.toReversed().map((activity) => {
    const { owed } = activity;
    const paused = Number.isFinite(activity.pausedLeft);
    const pending = Number.isFinite(activity.startsAt); // starts later
    const card = element('article', `card activity${owed ? ' alert' : ''}${paused ? ' paused' : ''}${pending ? ' pending' : ''}`, '');
    card.dataset.card = activity.id;
    if (rang.has(activity.id)) card.classList.add('rang');
    const remove = element('button', 'icon delete', '×');
    remove.setAttribute('aria-label', `Sterge ${activity.name}`);
    remove.addEventListener('click', async () => {
      if (!confirm(`Stergi "${activity.name}"?`)) return;
      try {
        await request('DELETE', `/api/activities/${activity.id}`);
      } catch (err) {
        showError(err.message);
      }
    });
    const edit = element('button', 'icon edit', '\u270E\uFE0E');
    edit.setAttribute('aria-label', `Modifica ${activity.name}`);
    edit.addEventListener('click', () => startEdit(activity));
    // The name, and on a paused or waiting card the button that folds it down to just that.
    const title = element('div', 'title-row', '');
    title.append(element('h2', '', activity.name));
    if (paused || pending) title.append(createFoldButton(activity));
    // Folded: the name, delete, the drag dots, and in the corner play (which also unfolds it),
    // or the time left until the start.
    if (activity.collapsed) {
      card.classList.add('collapsed');
      const corner = pending ? createStartTimer(activity) : createPauseButton(activity);
      card.append(title, corner, createGrip(activity, card), remove);
      return card;
    }
    const when = `${describeHours(activity.window)}, ${describeEvery(activity.everySeconds)}`;
    card.append(title, element('p', '', when));
    if (pending) card.append(element('p', 'starts', `Incepe ${describeStart(activity.startsAt)}`));
    if (owed > 1) card.append(element('p', 'skips', describeSkips(owed - 1)));
    if (owed) card.append(element('p', 'now', 'E timpul!'), createDoneButton(activity));
    // Bottom row: today's Hell Yeahs on the left, the time left and pause / play on the right.
    const [tally, history] = createTally(activity);
    const foot = element('div', 'card-foot', '');
    foot.append(tally);
    if (pending) {
      // Nothing to pause or restart yet: the frame takes the whole corner.
      foot.append(createStartTimer(activity));
    } else {
      // Restart goes with the timer it resets: one bordered group, left of pause / play.
      const timer = element('div', 'timer', '');
      timer.append(createRestartButton(activity, paused), createTimeLeft(activity, paused));
      foot.append(timer, createPauseButton(activity));
    }
    card.append(foot);
    if (history) card.append(history);
    card.append(createGrip(activity, card), remove, edit);
    return card;
  }));
  rang.clear();
  if (fresh.length) slideIn(fresh, before);
  if (focused) document.querySelector(`.${focusedKind}[data-id="${focused}"]`)?.focus({ preventScroll: true });
  document.title = state.activities.some((a) => a.owed) ? '(!) MoveYoSelf' : 'MoveYoSelf';
  updateCountdowns();
}

function applyState(next) {
  const changed = JSON.stringify(next.activities) !== JSON.stringify(state.activities)
    || next.today !== state.today; // past midnight, "Azi" is a new day
  state = next;
  clockOffset = next.now - Date.now();
  if (changed) renderActivities();
  if (editing && !next.activities.some((a) => a.id === editing.id)) {
    closeWizard();
    showError('Cardul a fost sters.');
  }
  $('links').replaceChildren(...next.links.map((href) => {
    const link = element('a', '', href);
    link.href = href;
    return link;
  }));
  $('user-name').textContent = next.user?.name ?? '';
  showPhones();
}

// --- Phone notifications (ntfy): each phone has its own topic, kept by its browser ---

const TOPIC_KEY = 'moveyoself.ntfy';
// Only the PC running the server may switch every phone off.
const isServerPc = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
// ntfy is a phone app, so only phones and tablets activate. iPads present themselves as Macs.
const isPhone = navigator.userAgentData?.mobile
  || /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
$('phone-self').hidden = !isPhone;
$('phone-elsewhere').hidden = isPhone;
let shownActive = null; // the mode the field was last filled for
let shownPhones = null; // the names last listed for the server PC

function myTopic() {
  try {
    return localStorage.getItem(TOPIC_KEY);
  } catch {
    return null; // storage blocked: the phone can still activate, it just forgets the name
  }
}

function rememberTopic(topic) {
  try {
    localStorage.setItem(TOPIC_KEY, topic);
  } catch { /* see myTopic */ }
}

function showPhones() {
  const phones = state.phones ?? [];
  const topic = myTopic();
  const active = Boolean(topic) && phones.includes(topic);

  const notch = $('phone-state');
  notch.classList.toggle('on', active || (isServerPc && phones.length > 0));
  notch.textContent = isPhone && !isServerPc
    ? `(${active ? 'activ' : 'oprit'})`
    : `(${active ? 'activ, ' : ''}${phones.length} ${phones.length === 1 ? 'telefon' : 'telefoane'})`;

  $('phone-on').hidden = active;
  $('phone-test').hidden = !active;
  $('phone-off').hidden = !active;
  $('topic').readOnly = active;
  // Refill the field only when the mode changes, so typing is never overwritten.
  if (active !== shownActive && document.activeElement !== $('topic')) {
    shownActive = active;
    $('topic').value = topic ?? '';
  }

  $('phone-all').hidden = !isServerPc;
  $('phone-count').textContent = phones.length === 1
    ? 'Ai 1 telefon care primeste notificari.'
    : `Ai ${phones.length} telefoane care primesc notificari.`;
  if (phones.length) $('phone-count').textContent += ' Opreste numele care nu mai sunt in aplicatia ntfy.';
  $('phone-off-all').disabled = phones.length === 0;
  // Redrawn only on change: the state arrives every 30 s and would drop the focus.
  if (isServerPc && phones.join() !== shownPhones) {
    shownPhones = phones.join();
    $('phone-list').replaceChildren(...phones.map(phoneItem));
  }
}

// The server cannot see who unsubscribed in ntfy, so the PC removes old names one by one.
function phoneItem(name) {
  const item = element('li', '', '');
  const remove = element('button', 'phone-remove', '×');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Opreste ${name}`);
  remove.addEventListener('click', () => {
    if (!confirm(`Opresti notificarile pentru ${name}?`)) return;
    phoneAction(remove, async () => {
      await request('DELETE', `/api/phones/${encodeURIComponent(name)}`);
      return `${name} nu mai primeste notificari.`;
    });
  });
  item.append(element('span', '', name), remove);
  return item;
}

function phoneStatus(text) {
  $('phone-status').textContent = text;
}

function setPhoneOpen(open) {
  // The last action's outcome is old news once the panel is opened again.
  if (open) phoneStatus('');
  $('phone').classList.toggle('open', open);
  $('phone-toggle').setAttribute('aria-expanded', String(open));
  $('phone-panel').inert = !open;
  // A button rather than the field, so phones don't pop up the keyboard.
  if (open) {
    [...$('phone-panel').querySelectorAll('button')]
      .find((button) => button.offsetParent !== null)?.focus({ preventScroll: true });
  }
}

$('phone-toggle').addEventListener('click', () => {
  setPhoneOpen(!$('phone').classList.contains('open'));
});
$('phone-panel').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  setPhoneOpen(false);
  $('phone-toggle').focus();
});

// Runs one phone action with its button disabled, and shows the outcome.
async function phoneAction(button, action) {
  button.disabled = true;
  try {
    phoneStatus(await action());
  } catch (err) {
    phoneStatus(err.message);
  } finally {
    button.disabled = false;
    showPhones();
  }
}

$('phone-form').addEventListener('submit', (event) => {
  event.preventDefault();
  phoneAction($('phone-on'), async () => {
    const { topic } = await request('POST', '/api/phones', { topic: $('topic').value.trim() });
    rememberTopic(topic);
    shownActive = null;
    return 'Activ. Atinge numele ca sa-l copiezi, aboneaza-te la el in ntfy, apoi apasa "Trimite test".';
  });
});

// Once active, a tap on the name copies it, ready to paste into ntfy.
$('topic').addEventListener('click', async () => {
  const field = $('topic');
  if (!field.readOnly || !field.value) return;
  let copied;
  try {
    await navigator.clipboard.writeText(field.value);
    copied = true;
  } catch {
    // Phones reach the server over plain http, where browsers allow only the old way.
    field.setSelectionRange(0, field.value.length);
    copied = document.execCommand('copy');
  }
  phoneStatus(copied
    ? 'Copiat! Lipeste-l in ntfy la abonare.'
    : 'Nu am putut copia. Tine apasat pe nume si alege Copiaza.');
});

$('phone-test').addEventListener('click', () => {
  phoneAction($('phone-test'), async () => {
    phoneStatus('Trimit...');
    await request('POST', `/api/phones/${encodeURIComponent(myTopic())}/test`, {});
    return 'Trimis! Ar trebui sa apara pe telefon.';
  });
});

$('phone-off').addEventListener('click', () => {
  phoneAction($('phone-off'), async () => {
    // The name stays remembered, so activating again reuses the same ntfy subscription.
    await request('DELETE', `/api/phones/${encodeURIComponent(myTopic())}`);
    return 'Oprit pe acest telefon. Poti sterge si abonamentul din ntfy.';
  });
});

$('phone-off-all').addEventListener('click', () => {
  if (!confirm('Opresti notificarile pentru toate telefoanele tale?')) return;
  phoneAction($('phone-off-all'), async () => {
    await request('DELETE', '/api/phones');
    return 'Notificarile sunt oprite pentru toate telefoanele tale.';
  });
});

// --- Server ---

async function request(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Serverul nu raspunde.');
  }
  const data = await res.json();
  if (res.status === 401 && data.login) {
    // The cookie is gone (deleted, or the user no longer exists): ask for the name again.
    showLogin();
    throw Object.assign(new Error(data.error), { login: true });
  }
  if (!res.ok) throw new Error(data.error);
  return data;
}

// --- Who uses this device: a name, asked once and kept in a cookie by the server ---

let signedIn = false;
let helloTimer;

function showLogin() {
  if (!signedIn && !$('login').hidden) return;
  signedIn = false;
  disconnect();
  if (editing) closeWizard();
  // Nothing of the previous user stays on the page.
  state = { activities: [], links: [], phones: [] };
  shownActive = null;
  shownPhones = null;
  renderActivities();
  knownIds = null; // the next user's cards are not new: they just show
  setPhoneOpen(false);
  document.body.classList.add('logged-out');
  $('offline').hidden = true;
  $('login').hidden = false;
  $('login-error').hidden = true;
  $('login-name').value = '';
  $('login-name').focus();
}

function signIn(next, hello = '') {
  signedIn = true;
  $('login').hidden = true;
  document.body.classList.remove('logged-out');
  applyState(next);
  clearTimeout(helloTimer);
  $('hello').textContent = hello;
  if (hello) helloTimer = setTimeout(() => { $('hello').textContent = ''; }, 5000);
  reconnectIfStale();
}

// Opening the page: the server says whose cards these are, or that it doesn't know yet.
async function start() {
  try {
    signIn(await request('GET', '/api/state'));
  } catch (err) {
    if (err.login) return;
    $('offline').hidden = false;
    if (!signedIn) setTimeout(start, 3000);
  }
}

$('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('login-name').value.trim();
  const problem = name ? '' : 'Scrie-ti numele.';
  $('login-error').textContent = problem;
  $('login-error').hidden = !problem;
  if (problem) return;
  const button = $('login').querySelector('button');
  button.disabled = true;
  try {
    const me = await request('POST', '/api/login', { name });
    const hello = me.created ? `Bine ai venit, ${me.name}!` : `Bine ai revenit, ${me.name}!`;
    signIn(await request('GET', '/api/state'), hello);
  } catch (err) {
    if (!err.login) {
      $('login-error').textContent = err.message;
      $('login-error').hidden = false;
    }
  } finally {
    button.disabled = false;
  }
});

$('logout').addEventListener('click', async () => {
  if (!confirm(`Schimbi utilizatorul pe acest dispozitiv? Cardurile lui ${state.user?.name ?? ''} raman salvate.`)) return;
  try {
    await request('POST', '/api/logout', {});
    showLogin();
  } catch (err) {
    alert(err.message);
  }
});

// Live updates. A browser opens at most 6 connections to one server and each live stream
// holds one for good, so a few open tabs would block every other request. Only a visible
// page keeps the stream; a hidden one asks for the state every 30 s instead.
// Phones put background pages to sleep and their connection dies, often without an
// error and without the browser ever retrying, so the page reconnects itself.
const SILENCE = 45_000; // the server sends the state every 30 s
const POLL = 30_000;
let events = null;
let heardAt = 0;
let retry;

function disconnect() {
  events?.close();
  events = null;
  clearTimeout(retry);
}

function connect() {
  disconnect();
  heardAt = Date.now();
  events = new EventSource('/api/events');
  events.addEventListener('open', () => { $('offline').hidden = true; });
  events.addEventListener('error', () => {
    $('offline').hidden = false;
    // CLOSED means the browser gave up; otherwise it is already retrying.
    // A refused stream (no user any more) closes for good: ask the server what changed.
    if (events.readyState === EventSource.CLOSED) retry = setTimeout(start, 3000);
  });
  events.addEventListener('state', (event) => {
    heardAt = Date.now();
    $('offline').hidden = true;
    applyState(JSON.parse(event.data));
  });
  events.addEventListener('reminder', (event) => {
    heardAt = Date.now();
    // The state event that follows redraws the card.
    rang.add(JSON.parse(event.data).id);
    beep();
  });
}

function reconnectIfStale() {
  if (document.hidden || !signedIn) return disconnect();
  if (events?.readyState !== EventSource.OPEN || Date.now() - heardAt > SILENCE) connect();
  return undefined;
}

// A hidden page still beeps when a card gets a new reminder.
async function checkWhileHidden() {
  if (!document.hidden || !signedIn) return;
  let next;
  try {
    next = await request('GET', '/api/state');
  } catch {
    return; // tried again on the next round
  }
  if (!document.hidden || !signedIn) return; // the live stream took over meanwhile
  const reminded = next.activities.filter((a) => {
    const before = state.activities.find((b) => b.id === a.id);
    return before && a.owed > before.owed;
  });
  for (const activity of reminded) rang.add(activity.id);
  if (reminded.length) beep();
  applyState(next);
}

setInterval(reconnectIfStale, 5000);
setInterval(checkWhileHidden, POLL);
document.addEventListener('visibilitychange', reconnectIfStale);
addEventListener('pageshow', reconnectIfStale);
addEventListener('online', reconnectIfStale);

// --- Phone keyboard ---

// Android's back button hides the keyboard but leaves the field focused, so it stays
// highlighted. The visible page growing back by a keyboard's height means it was closed:
// let go of the field, as a tap elsewhere does.
const KEYBOARD = 150; // px; smaller changes are the browser's address bar
let viewHeight = visualViewport?.height ?? 0;
visualViewport?.addEventListener('resize', () => {
  const grew = visualViewport.height - viewHeight > KEYBOARD;
  viewHeight = visualViewport.height;
  const field = document.activeElement;
  if (isPhone && grew && field?.matches('input:not([type=radio])')) field.blur();
});

// --- Sound: browsers allow it only after the first tap or key press ---

let audio;
function unlockAudio() {
  audio ??= new AudioContext();
  audio.resume();
}
document.addEventListener('click', unlockAudio);
document.addEventListener('keydown', unlockAudio);

function beep() {
  if (!audio) return;
  audio.resume();
  for (const [delay, pitch] of [[0, 660], [0.2, 880]]) {
    const at = audio.currentTime + delay;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.25, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.18);
  }
}

// --- New card, or a saved one being edited ---

const SUMMARY = 4; // the edited card, after the four creation steps
const FIELDS = ['name', 'window', 'everySeconds', 'startsAt']; // the value set by each step

function showError(text) {
  $('error').textContent = text;
  $('error').hidden = !text;
}

function showStep(next) {
  step = next;
  // "Later" offers the next whole hour from when the step opens, not from page load.
  if (step === 3 && startMode() === 'now') fillStart(null);
  steps.forEach((section, i) => { section.hidden = i !== step; });
  $('back').hidden = step === 0 && !editing;
  $('save').hidden = Boolean(editing);
  $('confirm').hidden = !editing;
  for (const button of wizard.querySelectorAll('.next')) button.hidden = Boolean(editing);
  if (step === SUMMARY) {
    const { name, window: hours, everySeconds, startsAt } = editing.draft;
    const texts = [name, describeHours(hours), describeEvery(everySeconds), `Incepe ${describeStart(startsAt)}`];
    steps[SUMMARY].querySelectorAll('.field').forEach((field, i) => {
      field.textContent = texts[i];
      field.setAttribute('aria-label', `Modifica: ${texts[i]}`);
    });
  }
  syncConfirm();
  showError('');
  steps[step].querySelector('input:checked, input:not([type=radio]), .field').focus();
}

const mode = () => wizard.elements.mode.value;

function readHours() {
  return mode() === 'window' ? { from: from.get(), to: to.get() } : null;
}

function readForm() {
  return {
    name: $('name').value.trim(),
    window: readHours(),
    everySeconds: typedSeconds(),
    startsAt: readStart(),
  };
}

function fillForm({ name, window: hours, everySeconds, startsAt }) {
  $('name').value = name;
  fillEvery(everySeconds);
  wizard.elements.mode.value = hours ? 'window' : 'always';
  resetTimes();
  if (hours) {
    from.set(...hours.from.split(':').map(Number));
    to.set(...hours.to.split(':').map(Number));
  }
  syncMode();
  fillStart(startsAt);
}

// --- Start: now, or a day and an hour later on ---

const startMode = () => wizard.elements.start.value;
const startTime = createTimeField($('start-time'), syncConfirm);

// The chosen start (ms), null for now, NaN while the day or hour is not valid.
function readStart() {
  if (startMode() !== 'later') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec($('start-day').value);
  if (!match || !startTime.valid()) return NaN;
  const [h, m] = startTime.get().split(':').map(Number);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), h, m).getTime();
}

function syncStart() {
  $('later').hidden = startMode() !== 'later';
  $('start-day').min = dayValue(new Date(Date.now() + clockOffset));
}

// "Later" offers the next whole hour, until another is chosen.
function fillStart(startsAt) {
  const later = Number.isFinite(startsAt);
  const at = new Date(later ? startsAt : Date.now() + clockOffset);
  if (!later) at.setHours(at.getHours() + 1, 0, 0, 0);
  wizard.elements.start.value = later ? 'later' : 'now';
  $('start-day').value = dayValue(at);
  startTime.set(at.getHours(), at.getMinutes());
  syncStart();
}
for (const radio of wizard.elements.start) radio.addEventListener('change', syncStart);
fillStart(null);

// Is the open step (or, on the edited card, anything) different from the saved card?
function isChanged() {
  const values = step === SUMMARY ? editing.draft : readForm();
  const fields = step === SUMMARY ? FIELDS : [FIELDS[step]];
  return fields.some((f) => JSON.stringify(values[f]) !== JSON.stringify(editing.original[f]));
}

function syncConfirm() {
  if (editing) $('confirm').textContent = isChanged() ? 'Tanc' : 'Ok';
}

function startEdit(activity) {
  // A save in progress will reset the form when it finishes.
  if ($('save').disabled || $('confirm').disabled) return;
  const original = Object.fromEntries(FIELDS.map((f) => [f, activity[f]]));
  editing = { id: activity.id, original, draft: original };
  renderActivities();
  showStep(SUMMARY);
  wizard.scrollIntoView({ block: 'nearest' });
}

function closeWizard() {
  const wasEditing = editing;
  editing = null;
  wizard.reset();
  resetTimes();
  syncMode();
  fillStart(null);
  showEvery('min', null);
  showStep(0);
  if (wasEditing) renderActivities();
  wizard.scrollIntoView({ block: 'nearest' });
}

async function confirmEdit() {
  if (step !== SUMMARY) {
    editing.draft = { ...editing.draft, [FIELDS[step]]: readForm()[FIELDS[step]] };
    return showStep(SUMMARY);
  }
  if (!isChanged()) return closeWizard();

  $('confirm').disabled = true;
  $('back').disabled = true;
  try {
    await request('PUT', `/api/activities/${editing.id}`, editing.draft);
    if (editing) closeWizard();
  } catch (err) {
    showError(err.message);
  } finally {
    $('confirm').disabled = false;
    $('back').disabled = false;
  }
  return undefined;
}

function stepError() {
  if (step === 0 && !$('name').value.trim()) return 'Scrie ce vrei sa faci.';
  if (step === 1) {
    const hours = readHours();
    if (hours && !(from.valid() && to.valid())) return 'Ora nu e valida.';
    if (hours && hours.from === hours.to) return 'Orele trebuie sa fie diferite.';
  }
  if (step === 2) {
    const seconds = typedSeconds();
    if (seconds === null) {
      return unit === 'min' ? 'Scrie minutele, ca 30 sau 1:30.' : 'Scrie un numar intreg.';
    }
    if (seconds < 30 || seconds > 7 * UNITS.zi) {
      return 'Frecventa trebuie sa fie intre 30 de secunde si 7 zile.';
    }
    if (seconds >= 3600 && seconds % 60) return 'Peste o ora, frecventa se da in minute intregi.';
    if (seconds >= UNITS.zi && seconds % UNITS.zi) return 'Peste o zi, frecventa se da in zile intregi.';
  }
  if (step === 3) {
    const at = readStart();
    const now = Date.now() + clockOffset;
    if (Number.isNaN(at)) return 'Alege ziua si ora.';
    // An edited card may keep its own start, even if it is about to pass.
    if (at !== null && at <= now && at !== editing?.original.startsAt) return 'Ora de inceput a trecut.';
    if (at > now + 366 * DAY_MS) return 'Poti incepe cel mult peste un an.';
  }
  return '';
}

const from = createTimeField($('from'), syncConfirm);
const to = createTimeField($('to'), syncConfirm);

function resetTimes() {
  from.set(9, 0);
  to.set(17, 0);
}
resetTimes();

function syncMode() {
  $('hours').hidden = mode() !== 'window';
}
for (const radio of wizard.elements.mode) radio.addEventListener('change', syncMode);

// --- Frequency: typed in minutes, days or seconds, always saved in seconds ---

const UNITS = { min: 60, zi: 86_400, sec: 1 };
const UNIT_NAMES = { min: 'minute', zi: 'zile', sec: 'secunde' };
const CYCLE = ['min', 'zi', 'sec']; // the order a tap on the unit goes through
const MAX_EVERY = 7 * UNITS.zi; // a week, the longest frequency
let unit = 'min';

const everyText = () => $('every').value.trim();
// Minutes may carry seconds: "1:01", or "1.01" / "1,01" from a phone's number keypad.
const MIN_SEC = /^(\d+)(?:[:.,](\d{1,2}))?$/;

// The typed frequency in seconds, or null while it isn't a number above 0.
function typedSeconds() {
  let seconds;
  if (unit === 'min') {
    const match = MIN_SEC.exec(everyText());
    if (!match || Number(match[2] ?? 0) > 59) return null;
    seconds = Number(match[1]) * 60 + Number(match[2] ?? 0);
  } else {
    const n = Number(everyText());
    if (everyText() === '' || !Number.isInteger(n)) return null;
    seconds = n * UNITS[unit];
  }
  return seconds > 0 ? seconds : null;
}

// The number for the field in a unit: minutes as 1:01 when they carry seconds.
function everyValue(inUnit, seconds) {
  if (inUnit === 'min' && seconds % 60) return `${Math.floor(seconds / 60)}:${pad2(seconds % 60)}`;
  return String(seconds / UNITS[inUnit]);
}

// Under an hour, as minutes and seconds: 3330 s "55m30", like hours read "1h32".
const minutesText = (seconds) => `${pad2(Math.floor(seconds / 60))}m${pad2(seconds % 60)}`;

// The word after the number, or the other form of it: 92 min "= 1h32", 3330 s "= 55m30".
function describeUnit() {
  const seconds = typedSeconds();
  if (unit === 'zi') return seconds === UNITS.zi ? 'zi' : 'zile';
  if (unit === 'sec') {
    if (seconds >= 60) return `= ${minutesText(seconds)}`;
    return seconds === 1 ? 'secunda' : 'secunde';
  }
  if (seconds >= 3600 && seconds % 60 === 0) return `= ${hoursText(seconds)}`;
  // "1.5" from a phone keypad reads as 1 min 05 s: say so.
  if (seconds % 60 && !everyText().includes(':')) return `= ${minutesText(seconds)}`;
  return seconds === 60 ? 'minut' : 'minute';
}

function syncUnit() {
  const button = $('every-unit');
  const locked = !nextUnit();
  button.textContent = describeUnit();
  button.disabled = locked;
  button.setAttribute('aria-label', locked
    ? `Unitatea: ${UNIT_NAMES[unit]}.`
    : `Unitatea: ${UNIT_NAMES[unit]}. Atinge ca sa o schimbi.`);
  $('every-spin').hidden = unit !== 'sec';
  const seconds = typedSeconds();
  $('every-down').disabled = seconds !== null && seconds <= MIN_EVERY;
}

// In seconds, the arrows step the value by 15. They stop at the shortest frequency;
// going up past 59:45 the field turns into minutes, as typing 3600 does.
const SPIN_STEP = 15;
const MIN_EVERY = 30;
function spinEvery(direction) {
  const seconds = typedSeconds() ?? 0;
  const next = Math.max(MIN_EVERY, seconds + direction * SPIN_STEP);
  $('every').value = String(next);
  $('every').dispatchEvent(new Event('input', { bubbles: true }));
}
$('every-up').addEventListener('click', () => spinEvery(1));
$('every-down').addEventListener('click', () => spinEvery(-1));

function showEvery(nextUnit, seconds) {
  unit = nextUnit;
  if (seconds !== null) $('every').value = everyValue(unit, seconds);
  syncUnit();
}

// Typing moves only up: 3600 seconds or more become whole minutes,
// and whole days of minutes become days (1440 gives 1 zi). Past a week it stops at 7 zile.
$('every').addEventListener('input', () => {
  let seconds = typedSeconds();
  if (seconds !== null && seconds > MAX_EVERY) {
    showEvery('zi', MAX_EVERY);
    return;
  }
  if (seconds !== null && unit === 'sec' && seconds >= 3600) {
    seconds = Math.floor(seconds / 60) * 60;
    showEvery('min', seconds);
  }
  if (seconds !== null && unit === 'min' && seconds % UNITS.zi === 0) {
    showEvery('zi', seconds);
  }
  syncUnit();
});

// Can the value be written in this unit? Under an hour, seconds are fine in seconds or minutes
// (61 s is 1:01 minute); from an hour, only whole minutes (nobody wants "every 1h00 and 1 second");
// days only whole ones.
function fits(candidate, seconds) {
  if (seconds === null) return true;
  if (candidate === 'zi') return seconds % UNITS.zi === 0;
  if (candidate === 'min') return seconds < 3600 || seconds % 60 === 0;
  return seconds < 3600;
}

// The unit a tap goes to next, or null when the unit is locked: days once a number is typed
// (nobody wants "every 1 zi and 2 hours"), or a value no other unit fits (92 minute, 45 secunde).
function nextUnit() {
  const seconds = typedSeconds();
  if (seconds !== null && unit === 'zi') return null;
  const from = CYCLE.indexOf(unit);
  for (let i = 1; i < CYCLE.length; i++) {
    const candidate = CYCLE[(from + i) % CYCLE.length];
    if (fits(candidate, seconds)) return candidate;
  }
  return null;
}

// A tap rewrites the number in the next unit: 30 minute become 1800 secunde.
$('every-unit').addEventListener('click', () => {
  const next = nextUnit();
  if (!next) return;
  showEvery(next, typedSeconds());
  syncConfirm();
});

// A saved card opens in days if whole days, in minutes if whole minutes, else in seconds.
function fillEvery(seconds) {
  if (seconds % UNITS.zi === 0) showEvery('zi', seconds);
  else showEvery(seconds % 60 === 0 ? 'min' : 'sec', seconds);
}

wizard.addEventListener('input', syncConfirm);
for (const field of steps[SUMMARY].querySelectorAll('.field')) {
  field.addEventListener('click', () => {
    if ($('confirm').disabled) return;
    fillForm(editing.draft);
    showStep(Number(field.dataset.goto));
  });
}

$('back').addEventListener('click', () => {
  if (!editing) showStep(step - 1);
  else if (step === SUMMARY) closeWizard();
  else showStep(SUMMARY);
});

wizard.addEventListener('submit', async (event) => {
  event.preventDefault();
  const problem = stepError();
  if (problem) return showError(problem);
  if (editing) return confirmEdit();
  if (step < 3) return showStep(step + 1);

  $('save').disabled = true;
  try {
    await request('POST', '/api/activities', readForm());
    closeWizard();
  } catch (err) {
    showError(err.message);
  } finally {
    $('save').disabled = false;
  }
  return undefined;
});

setInterval(updateCountdowns, 1000);
start();
