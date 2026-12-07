'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sea = require('node:sea');
const { createApp } = require('./app');
const { createStore } = require('./store');
const windows = require('./windows');
const { sendNtfy } = require('./ntfy');

const packaged = sea.isSea();
const port = Number(process.env.PORT) || 4747;
const url = `http://localhost:${port}`;
const dataDir = process.env.DATA_DIR
  || (packaged ? windows.installDir : path.join(__dirname, '..'));
const PORT_TAKEN = `Portul ${port} este folosit de alt program. Inchide-l si incearca din nou.`;

function log(value) {
  const text = value instanceof Error ? value.stack : String(value);
  // The packaged exe has no console.
  if (!packaged) return console.log(text);
  try {
    const file = path.join(windows.installDir, 'app.log');
    fs.mkdirSync(windows.installDir, { recursive: true });
    const big = fs.existsSync(file) && fs.statSync(file).size > 1_000_000;
    fs.writeFileSync(file, `${new Date().toISOString()} ${text}\n`, { flag: big ? 'w' : 'a' });
  } catch { /* logging must never stop the app */ }
  return undefined;
}

const readAsset = (name) => (packaged
  ? sea.getAsset(name, 'utf8')
  : fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8'));

// 'ours' | 'other' | 'free'
async function portStatus() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, {
      signal: AbortSignal.timeout(2000),
    });
    const body = await res.json().catch(() => null);
    return body?.app === 'MoveYoSelf' ? 'ours' : 'other';
  } catch (err) {
    return err.cause?.code === 'ECONNREFUSED' ? 'free' : 'other';
  }
}

async function waitFor(wanted, seconds) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await portStatus() === wanted) return true;
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
  return false;
}

async function stopRunning() {
  if (await portStatus() !== 'ours') return;
  await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!await waitFor('free', 10)) throw new Error('Serverul pornit nu s-a oprit.');
  // Windows keeps the exe locked until the process is fully gone.
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
}

function serve({ openPage }) {
  const server = createApp({
    store: createStore(dataDir),
    port,
    readAsset,
    log,
    onReminder: (activity) => windows.notify(
      { title: activity.name, body: 'E timpul! Misca-te!', url, installed: packaged },
      (err) => log(`Notificare esuata: ${err.message}`),
    ),
    sendPhone: sendNtfy,
    onShutdown: () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 300);
    },
  });
  server.on('error', async (err) => {
    log(err);
    if (err.code === 'EADDRINUSE' && await portStatus() === 'ours') {
      if (openPage) windows.openBrowser(url);
      process.exit(0);
    }
    if (packaged) await windows.dialog(err.code === 'EADDRINUSE' ? PORT_TAKEN : err.message);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => {
    log(`MoveYoSelf: ${url}`);
    if (openPage) windows.openBrowser(url);
  });
}

async function install() {
  const status = await portStatus();
  if (status === 'other') throw new Error(PORT_TAKEN);
  const upToDate = windows.installedCopyMatches();
  if (!upToDate) {
    await stopRunning();
    windows.copyExe();
  }
  windows.register();
  if (!upToDate || status === 'free') windows.startInstalled();
  if (!await waitFor('ours', 20)) {
    throw new Error(`Serverul nu a pornit. Vezi ${path.join(windows.installDir, 'app.log')}`);
  }
  windows.openBrowser(url);
}

async function uninstall() {
  await stopRunning();
  windows.unregister();
  await windows.dialog(
    `MoveYoSelf a fost oprit si nu mai porneste cu Windows.\nCardurile tale raman in ${windows.installDir}`,
  );
}

async function main() {
  if (!packaged) return serve({ openPage: false });
  if (process.argv.includes('--uninstall')) return uninstall();
  if (windows.isInstalledCopy()) {
    return serve({ openPage: !process.argv.includes('--background') });
  }
  return install();
}

main().catch(async (err) => {
  log(err);
  if (packaged) await windows.dialog(err.message);
  process.exit(1);
});
