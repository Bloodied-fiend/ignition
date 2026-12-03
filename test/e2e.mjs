// Walk every screen in headless Chrome at iPhone size and screenshot each.
// Usage: node test/e2e.mjs <outDir> [url]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const OUT = process.argv[2];
const URL_ = process.argv[3] || 'https://bloodied-fiend.github.io/ignition/';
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
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/navigator.vibrate/.test(m.params.entry.text)) errors.push(m.params.entry.text + ' ' + (m.params.entry.url || '')); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result.exceptionDetails ? 'ERR ' + r.result.exceptionDetails.text : r.result.result.value; };
  const shot = async name => { await wait(400); const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64')); };
  const screen = () => ev(`[...document.querySelectorAll('section.on')].map(s=>s.id).join(',')`);
  const click = sel => ev(`document.querySelector('${sel}').click()`);
  const seed = rows => ev(`localStorage.setItem('ignition.launches', JSON.stringify(${rows})); location.reload()`);

  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: URL_ }); await wait(2500);
  const out = [];
  const check = (label, got, want) => { const ok = got === want; out.push(`${ok ? 'PASS' : 'FAIL'} ${label}: ${got}`); if (!ok) process.exitCode = 1; };

  check('first open', await screen(), 'idle,setup'); await shot('0-setup');
  await click('#setupBtn');
  check('commit button disabled empty', await ev(`document.querySelector('#commitBtn').disabled`), true);
  await shot('1-commit');
  await ev(`(()=>{const t=document.querySelector('#task'),f=document.querySelector('#first');t.value='Write the NCOER draft';f.value='Open laptop, pull up the file';t.dispatchEvent(new Event('input'))})()`);
  check('commit button enabled', await ev(`document.querySelector('#commitBtn').disabled`), false);
  await click('#commitBtn');
  check('commit now -> launch', await screen(), 'launch'); await wait(1500); await shot('2-launch');
  check('countdown', (await ev(`document.querySelector('#countdown').textContent`)).startsWith('9:5'), true);
  await click('#startedBtn');
  check('started', await screen(), 'started'); await shot('3-flash');
  await wait(3200); await shot('4-started');
  check('flash gone after 3s', await ev(`document.querySelector('#flash').style.display`), 'none');
  await click('#doneBtn'); check('done -> idle', await screen(), 'idle');

  // armed: pick the first 15-minute slot
  await ev(`(()=>{const t=document.querySelector('#task'),f=document.querySelector('#first'),w=document.querySelector('#when');t.value='Gym';f.value='Put shoes on';w.selectedIndex=1;t.dispatchEvent(new Event('input'))})()`);
  await click('#commitBtn'); check('commit later -> armed', await screen(), 'armed'); await shot('5-armed');
  await click('#releaseBtn'); check('release -> idle', await screen(), 'idle');

  // miss: a launch whose window closed a minute ago
  const past = Date.now() - 11 * 60e3;
  await seed(`[{id:'m',task:'Dishes',first_action:'Turn on the tap',private:false,kind:'normal',parent_id:null,mode_id:'standard',window_seconds:600,committed_at:${past},window_open_at:${past},started_at:null,latency_s:null,done_at:null,outcome:'open'}]`);
  await wait(2000);
  check('expired window -> reentry', await screen(), 'reentry'); await shot('6-reentry');
  await click('#goBtn'); check('go -> launch', await screen(), 'launch');
  check('2-minute window', (await ev(`document.querySelector('#countdown').textContent`)).startsWith('2:0') || (await ev(`document.querySelector('#countdown').textContent`)).startsWith('1:5'), true);
  await shot('7-reentry-launch');
  await click('#startedBtn');
  check('return recorded', await ev(`JSON.parse(localStorage.getItem('ignition.launches')).at(-1).kind+'/'+JSON.parse(localStorage.getItem('ignition.launches')).at(-1).outcome`), 'reentry/started');

  // offline reload from service worker cache
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await send('Page.reload', {}); await wait(2500);
  check('offline reload', await screen(), 'started');

  out.push('errors: ' + (errors.length ? errors.join(' || ') : 'none'));
  if (errors.length) process.exitCode = 1;
  console.log(out.join('\n'));
  ws.close();
} finally { chrome.kill(); }
