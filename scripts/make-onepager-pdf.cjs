#!/usr/bin/env node
// Regenerate jobseam-onepager.pdf from jobseam-onepager.html.
//
// Usage (from the repo root):  node scripts/make-onepager-pdf.cjs [page.html] [output.pdf]
// Defaults: jobseam-onepager.html -> jobseam-onepager.pdf
//
// Starts serve.py on a free port so the page's /assets styles load, opens the page in
// headless Google Chrome, hides the site header and footer, and prints an A4 PDF with
// screen styles and backgrounds. Needs Node 22+ (built-in fetch and WebSocket) and Chrome.
// Set CHROME_PATH if Chrome is not in the default macOS location.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const page = process.argv[2] || 'jobseam-onepager.html';
const out = path.resolve(ROOT, process.argv[3] || 'jobseam-onepager.pdf');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEBUG_PORT = 9333;
const HIDE_CSS = 'header,footer,.skip-link,a[href="#main"]{display:none!important}';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  const server = spawn('python3', ['-u', 'serve.py', '0'], { cwd: ROOT });
  const base = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`serve.py exited with code ${code}`)));
    server.stdout.on('data', (d) => {
      const m = String(d).match(/http:\/\/localhost:\d+/);
      if (m) resolve(m[0]);
    });
  });
  return { server, base };
}

async function connect() {
  let targets = [];
  for (let i = 0; i < 40 && !targets.some((t) => t.type === 'page'); i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json(); } catch {}
    if (!targets.some((t) => t.type === 'page')) await sleep(250);
  }
  const target = targets.find((t) => t.type === 'page');
  if (!target) throw new Error('Chrome did not start (check CHROME_PATH)');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const send = (method, params = {}) => new Promise((resolve) => {
    const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { ws, send };
}

(async () => {
  const { server, base } = startServer();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'onepager-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  try {
    const url = `${await base}/${page}`;
    const { ws, send } = await connect();
    await send('Page.enable');
    await send('Emulation.setEmulatedMedia', { media: 'screen' });
    await send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 1754, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url });
    await sleep(4000);
    await send('Runtime.evaluate', { expression: `(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(HIDE_CSS)};document.head.appendChild(s)})()` });
    await sleep(500);
    const res = await send('Page.printToPDF', {
      paperWidth: 8.27, paperHeight: 11.69, printBackground: true,
      marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4,
    });
    if (!res.result) throw new Error(JSON.stringify(res.error || res));
    fs.writeFileSync(out, Buffer.from(res.result.data, 'base64'));
    ws.close();
    console.log(`Wrote ${path.relative(ROOT, out)} from ${page}`);
  } finally {
    const chromeExited = new Promise((r) => { chrome.once('exit', r); setTimeout(r, 5000); });
    chrome.kill();
    server.kill();
    await chromeExited;
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
})().catch((err) => { console.error(err.message || err); process.exit(1); });
