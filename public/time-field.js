'use strict';

// "HH : MM" field. Each half can be typed into, or picked from the list below it.

const two = (n) => String(n).padStart(2, '0');

function make(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function createSegment(parent, { label, max, step, onDone, onChange }) {
  const box = make('div', 'segment');
  const input = make('input', '');
  const list = make('div', 'options');
  list.id = `${parent.id}-${label}`;
  list.hidden = true;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  Object.assign(input, { inputMode: 'numeric', maxLength: 2, autocomplete: 'off' });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', label);
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  const valid = () => /^\d{1,2}$/.test(input.value) && Number(input.value) <= max;

  function mark() {
    input.setAttribute('aria-invalid', String(!valid()));
    for (const option of list.children) {
      const selected = valid() && Number(option.textContent) === Number(input.value);
      option.setAttribute('aria-selected', String(selected));
      // Scroll only the list, never the page.
      if (selected) {
        list.scrollTop = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2;
      }
    }
    onChange?.();
  }
  function toggle(open) {
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (open) mark();
  }
  function set(value) {
    input.value = two(value);
    mark();
  }
  function done() {
    toggle(false);
    onDone?.();
  }
  function open() {
    input.select();
    toggle(true);
  }

  for (let i = 0; i <= max; i += step) {
    const option = make('div', '', two(i));
    option.setAttribute('role', 'option');
    option.addEventListener('click', () => { set(i); done(); });
    list.append(option);
  }
  // Keep focus in the input, otherwise the list closes before the click lands.
  list.addEventListener('mousedown', (event) => event.preventDefault());

  input.addEventListener('focus', open);
  input.addEventListener('click', open);
  input.addEventListener('blur', () => {
    if (valid()) set(Number(input.value));
    toggle(false);
  });
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '');
    mark();
    // "9" can only mean 09, so there is no need to wait for a second digit.
    const complete = input.value.length === 2 || Number(input.value) * 10 > max;
    if (valid() && complete) {
      set(Number(input.value));
      done();
    }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') toggle(false);
    const direction = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    toggle(true);
    const current = valid() ? Number(input.value) : 0;
    set((current + direction + max + 1) % (max + 1));
    input.select();
  });

  box.append(input, list);
  return { box, input, valid, set };
}

function createTimeField(parent, onChange) {
  const minute = createSegment(parent, { label: 'Minute', max: 59, step: 5, onChange });
  const hour = createSegment(parent, {
    label: 'Ora',
    max: 23,
    step: 1,
    onDone: () => minute.input.focus(),
    onChange,
  });
  const clock = make('div', 'clock');
  clock.append(hour.box, ':', minute.box);
  parent.append(clock);
  return {
    valid: () => hour.valid() && minute.valid(),
    get: () => `${two(hour.input.value)}:${two(minute.input.value)}`,
    set(h, m) {
      hour.set(h);
      minute.set(m);
    },
  };
}
