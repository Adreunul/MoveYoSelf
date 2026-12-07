'use strict';

const SERVER = 'https://ntfy.sh/';

// JSON publishing keeps any characters in the title; ntfy's headers would not.
async function sendNtfy(topic, { title, message, click }) {
  let res;
  try {
    res = await fetch(SERVER, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic, title, message, priority: 3, tags: ['running'], ...(click && { click }),
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? 'nu raspunde' : 'fara internet?';
    throw new Error(`Nu am putut trimite la ntfy (${reason}).`);
  }
  if (!res.ok) throw new Error(`Nu am putut trimite la ntfy (${res.status}).`);
}

module.exports = { sendNtfy };
