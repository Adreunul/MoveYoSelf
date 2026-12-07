'use strict';

// Produces dist/MoveYoSelf.exe: node.exe with the app and page embedded.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const { inject } = require('postject');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
const out = (name) => path.join(dist, name);

// Task Manager lists programs by FileDescription, not by file name.
function setDescription(exe, text) {
  const utf16 = (s) => Buffer.from(`${s}\0`, 'utf16le');
  const key = utf16('FileDescription');
  const oldValue = utf16('Node.js JavaScript Runtime');
  const newValue = utf16(text);
  const keyAt = exe.indexOf(key);
  const valueAt = keyAt < 0 ? -1 : exe.indexOf(oldValue, keyAt + key.length);
  // The value follows its key, after at most one padding character.
  if (valueAt < 0 || valueAt - (keyAt + key.length) > 2) {
    throw new Error('FileDescription not found in node.exe');
  }
  if (newValue.length > oldValue.length) throw new Error('Description is too long');
  exe.fill(0, valueAt, valueAt + oldValue.length);
  newValue.copy(exe, valueAt);
  // The entry header before the key is: length, value length (in characters), type.
  exe.writeUInt16LE(newValue.length / 2, keyAt - 4);
}

function prepareNodeExe() {
  let exe = fs.readFileSync(process.execPath);
  const optional = exe.readUInt32LE(0x3c) + 24;
  if (exe.readUInt16LE(optional) !== 0x20b) throw new Error('Expected a 64-bit node.exe');

  // Subsystem 2 = windowed program, so no console window stays open.
  exe.writeUInt16LE(2, optional + 68);
  setDescription(exe, 'MoveYoSelf');

  // Changing the file invalidates Node's signature, so remove it cleanly.
  const certificate = optional + 112 + 4 * 8;
  const offset = exe.readUInt32LE(certificate);
  const size = exe.readUInt32LE(certificate + 4);
  exe.fill(0, certificate, certificate + 8);
  if (offset && offset + size === exe.length) exe = exe.subarray(0, offset);
  return exe;
}

async function build() {
  if (process.platform !== 'win32') throw new Error('Build on Windows.');
  fs.mkdirSync(dist, { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(root, 'src', 'server.js')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    outfile: out('bundle.js'),
  });

  const assets = Object.fromEntries(
    fs.readdirSync(path.join(root, 'public')).map((f) => [f, path.join(root, 'public', f)]),
  );
  fs.writeFileSync(out('sea.json'), JSON.stringify({
    main: out('bundle.js'),
    output: out('app.blob'),
    disableExperimentalSEAWarning: true,
    assets,
  }));
  execFileSync(process.execPath, ['--experimental-sea-config', out('sea.json')], { stdio: 'inherit' });

  fs.writeFileSync(out('MoveYoSelf.exe'), prepareNodeExe());
  await inject(out('MoveYoSelf.exe'), 'NODE_SEA_BLOB', fs.readFileSync(out('app.blob')), {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  });
  for (const name of ['bundle.js', 'sea.json', 'app.blob']) fs.rmSync(out(name));
  console.log(`Built ${out('MoveYoSelf.exe')}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
