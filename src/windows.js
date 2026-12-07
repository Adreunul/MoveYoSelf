'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const APP = 'MoveYoSelf';
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const POWERSHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const REG = path.join(SYSTEM32, 'reg.exe');
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const TOAST_KEY = `HKCU\\Software\\Classes\\AppUserModelId\\${APP}`;
// Already known to Windows, so development needs no registry entry.
const POWERSHELL_APP_ID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

const installDir = path.join(process.env.LOCALAPPDATA || '.', APP);
const installedExe = path.join(installDir, `${APP}.exe`);

// User text reaches PowerShell only through environment variables.
function powershell(script, env, onError = () => {}) {
  const child = spawn(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } },
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', onError);
  child.on('close', (code) => { if (code) onError(new Error(stderr.trim() || `exit ${code}`)); });
  return child;
}

const TOAST = `
$ErrorActionPreference = 'Stop'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml('<toast activationType=''protocol''><visual><binding template=''ToastGeneric''><text/><text/></binding></visual></toast>')
$x.DocumentElement.SetAttribute('launch', $env:MYA_URL)
$t = $x.GetElementsByTagName('text')
[void]$t.Item(0).AppendChild($x.CreateTextNode($env:MYA_TITLE))
[void]$t.Item(1).AppendChild($x.CreateTextNode($env:MYA_BODY))
$n = New-Object Windows.UI.Notifications.ToastNotification $x
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:MYA_APP).Show($n)
`;

function notify({ title, body, url, installed }, onError) {
  powershell(TOAST, {
    MYA_TITLE: title,
    MYA_BODY: body,
    MYA_URL: url,
    MYA_APP: installed ? APP : POWERSHELL_APP_ID,
  }, onError);
}

// Resolves once the person closes the dialog.
function dialog(text) {
  return new Promise((resolve) => {
    const child = powershell(
      `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:MYA_BODY, '${APP}')`,
      { MYA_BODY: text },
    );
    child.on('close', resolve);
    child.on('error', resolve);
  });
}

function openBrowser(url) {
  const child = spawn(path.join(SYSTEM32, 'rundll32.exe'), ['url.dll,FileProtocolHandler', url], {
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', () => {});
  child.unref();
}

function reg(...args) {
  execFileSync(REG, args, { windowsHide: true, stdio: 'ignore' });
}

function register() {
  reg('add', RUN_KEY, '/v', APP, '/t', 'REG_SZ', '/d', `"${installedExe}" --background`, '/f');
  reg('add', TOAST_KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', APP, '/f');
}

function unregister() {
  for (const args of [['delete', RUN_KEY, '/v', APP, '/f'], ['delete', TOAST_KEY, '/f']]) {
    try { reg(...args); } catch { /* already gone */ }
  }
}

const isInstalledCopy = () =>
  path.resolve(process.execPath).toLowerCase() === path.resolve(installedExe).toLowerCase();

function installedCopyMatches() {
  try {
    return fs.statSync(installedExe).size === fs.statSync(process.execPath).size
      && fs.readFileSync(installedExe).equals(fs.readFileSync(process.execPath));
  } catch {
    return false;
  }
}

function copyExe() {
  fs.mkdirSync(installDir, { recursive: true });
  fs.copyFileSync(process.execPath, installedExe);
}

function startInstalled() {
  const child = spawn(installedExe, ['--background'], {
    cwd: installDir,
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', () => {});
  child.unref();
}

module.exports = {
  installDir, notify, dialog, openBrowser, register, unregister,
  isInstalledCopy, installedCopyMatches, copyExe, startInstalled,
};
