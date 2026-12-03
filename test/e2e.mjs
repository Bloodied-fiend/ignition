// Walk the app in headless Chrome at phone size against the e2e test branch, screenshotting each screen.
// Serve the repo on 127.0.0.1:8787 first (that origin talks to the test branch, never production).
// Usage: node test/e2e.mjs <outDir> [url]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const OUT = process.argv[2];
const URL_ = process.argv[3] || 'http://127.0.0.1:8787/';
const prof = mkdtempSync(join(tmpdir(), 'ign-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', `--user-data-dir=${prof}`, '--remote-debugging-port=9334', 'about:blank'], { stdio: 'ignore' });
try {
  let targets;
  for (let i = 0; i < 40 && !targets; i++) { try { targets = await (await fetch('http://127.0.0.1:9334/json')).json(); } catch { await wait(250); } }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(); const errors = [];
  ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/navigator.vibrate|ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(m.params.entry.text)) errors.push(m.params.entry.text + ' ' + (m.params.entry.url || '')); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result.exceptionDetails ? 'ERR ' + r.result.exceptionDetails.text : r.result.result.value; };
  const shot = async name => { await wait(400); const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64')); };
  const screen = () => ev(`[...document.querySelectorAll('section.on')].map(s=>s.id).join(',')`);
  const step = () => ev(`document.querySelector('.step.on')?.dataset.step`);
  const click = sel => ev(`document.querySelector('${sel}').click()`);
  // ask the server itself, not the page's optimistic cache
  const srv = () => ev(`import('./api.js').then(m => m.post({ op: 'state' })).then(r => r.body)`);
  const server = async () => (await srv())?.last?.outcome;
  const out = [];
  const check = (label, got, want) => { const ok = got === want; out.push(`${ok ? 'PASS' : 'FAIL'} ${label}: ${got}`); if (!ok) process.exitCode = 1; };
  const until = async (fn, want, ms = 8000) => { let v; for (const t = Date.now(); Date.now() - t < ms; await wait(250)) if ((v = await fn()) === want) break; return v; };

  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Browser.grantPermissions', { permissions: ['notifications'], origin: new URL(URL_).origin });
  // a fixed owner secret for the e2e branch, so every run is the same phone (test branch only, never production)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === 'http://127.0.0.1:8787' && !localStorage.getItem('ignition.secret')) localStorage.setItem('ignition.secret', '${'e2e0'.repeat(16)}')` });
  await send('Page.navigate', { url: URL_ }); await wait(2500);
  // leave the server idle whatever the last run did
  for (const t of ['release', 'done', 'drop']) await ev(`import('./api.js').then(m => m.post({ op: 'event', ev: { type: '${t}', id: crypto.randomUUID() } }))`);
  await ev(`location.reload()`); await wait(2500);

  check('first open shows setup rule', await step(), 'rule'); await shot('0-rule');
  await click('#setupBtn');
  check('times step', await step(), 'times'); await shot('1-times');
  await click('#setupBtn');
  check('settings saved -> notify step', await until(step, 'notify'), 'notify');
  check('server has anchors', (await srv()).settings.anchors.join(','), '08:00,12:00,18:00');
  await click('#setupBtn');
  const msg = await until(() => ev(`document.querySelector('#notifyMsg').textContent`), 'Tap the test notification.');
  out.push(`INFO headless push subscribe: ${msg || '(no message)'}`); await shot('2-notify');
  // headless Chrome can't receive the test push; the phone exit test covers that. Skip past setup:
  await ev(`localStorage.setItem('ignition.setup','done'); document.querySelector('#setup').classList.remove('on')`);

  await ev(`(()=>{const t=document.querySelector('#task'),f=document.querySelector('#first');t.value='Write the NCOER draft';f.value='Open laptop, pull up the file';t.dispatchEvent(new Event('input'))})()`);
  await click('#commitBtn');
  check('commit now -> launch on screen', await screen(), 'launch');
  check('server has it open', await until(server, 'open'), 'open'); await shot('3-launch');
  await click('#startedBtn');
  check('started on screen', await screen(), 'started');
  check('server has it started', await until(server, 'started'), 'started');
  await wait(3200); await shot('4-started');
  await click('#doneBtn');
  check('done -> idle', await screen(), 'idle');

  await ev(`(()=>{const t=document.querySelector('#task'),f=document.querySelector('#first'),w=document.querySelector('#when');t.value='Gym';f.value='Put shoes on';w.selectedIndex=1;t.dispatchEvent(new Event('input'))})()`);
  await click('#commitBtn'); check('commit later -> armed', await screen(), 'armed');
  check('server armed', await until(server, 'armed'), 'armed'); await shot('5-armed');
  await click('#releaseBtn'); check('release -> idle', await screen(), 'idle');
  check('server released', await until(server, 'released'), 'released');

  // offline: commit and Started with no network, then reconnect
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await ev(`(()=>{const t=document.querySelector('#task'),f=document.querySelector('#first');t.value='Offline task';f.value='Pick up the pen';t.dispatchEvent(new Event('input'))})()`);
  await click('#commitBtn'); check('offline commit -> launch', await screen(), 'launch');
  await wait(1500); await click('#startedBtn'); check('offline started', await screen(), 'started');
  check('two events queued', await ev(`new Promise(r=>{const q=indexedDB.open('ignition');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get('queue');g.onsuccess=()=>r(g.result.map(e=>e.type).join(','))}})`), 'commit,started');
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  check('queued events reach the server', await until(server, 'started', 15000), 'started');
  const fin = (await srv()).last;
  check('server kept the offline tap time', fin.latency_s <= 3, true);
  check('server task is the offline one', fin.task, 'Offline task');
  await click('#doneBtn');

  out.push('errors: ' + (errors.length ? errors.join(' || ') : 'none'));
  if (errors.length) process.exitCode = 1;
  console.log(out.join('\n'));
  ws.close();
} finally { chrome.kill(); }
