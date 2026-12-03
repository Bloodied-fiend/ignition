import { transition, stateOf, windowEnd } from './loop.js';
import { inQuiet } from './schedule.js';
import { COPY } from './copy.js';
import MODE from './modes/standard.js';
import { kv } from './idb.js';
import { post, enqueue, flush } from './api.js';

const $ = id => document.getElementById(id);

// Server state, cached so a warm open renders before the network answers. The server owns time and state.
let S = JSON.parse(localStorage.getItem('ignition.state') || 'null') || { last: null, settings: {}, subOk: false };
let skew = Number(localStorage.getItem('ignition.skew') || 0); // device clock minus server clock
const serverNow = () => Date.now() - skew;
const save = () => localStorage.setItem('ignition.state', JSON.stringify(S));

// The newest launch with time-based transitions applied, for display only (the server persists them).
function view(now) {
  let l = S.last;
  for (let r; (r = transition(l, { type: 'tick' }, now)).rows.length;) l = r.rows.at(-1);
  return l;
}

async function adopt(r) {
  if (!r) return;
  if (r.status === 403) return openSetup('recover');
  if (r.status !== 200) return;
  if ((await kv.get('queue'))?.length) return; // local taps not yet sent: keep showing them
  S = r.body; save();
  skew = (await kv.get('skew')) ?? skew; localStorage.setItem('ignition.skew', skew);
  if (!S.subOk && localStorage.getItem('ignition.setup') === 'done' && !$('setup').classList.contains('on')) openSetup('notify');
}
let syncing = null, again = false;
function sync() {
  if (syncing) { again = true; return syncing; } // a tap during a sync gets its own pass right after
  return (syncing = (async () => {
    try { await adopt((await flush()) ?? (await post({ op: 'state' }))); } catch {} // offline: keep the cache
    finally { syncing = null; render(); if (again) { again = false; sync(); } }
  })());
}

async function fire(ev) {
  const r = transition(view(serverNow()), ev, serverNow());
  if (!r.rows.length) return;
  S.last = r.rows.at(-1); save(); render(); // optimistic: the screen changes on the tap, not on the network
  await enqueue(ev);
  sync();
}

const mmss = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`; };
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// static copy
document.documentElement.style.setProperty('--accent', MODE.accent);
$('task').placeholder = COPY.taskPlaceholder;
$('first').placeholder = COPY.actionPlaceholder;
$('phrase').placeholder = COPY.setupRecoverPrompt;
$('modeName').textContent = MODE.name;
for (const [id, k] of [['commitBtn', 'commit'], ['releaseBtn', 'release'], ['startedBtn', 'started'], ['doneBtn', 'done'],
  ['goBtn', 'go'], ['dropBtn', 'drop'], ['reTitle', 'reentryTitle'], ['setupStarted', 'setupStarted'], ['setupInstall', 'setupInstall'],
  ['recoverLink', 'setupRecover'], ['setupTimes', 'setupTimes'], ['anchorsLabel', 'anchorsLabel'], ['quietLabel', 'quietLabel'],
  ['againBtn', 'setupSendAgain'], ['setupPhrase', 'setupPhrase']]) $(id).textContent = COPY[k];

// launch time: Now, then 15-minute steps for 24 hours, minus quiet hours
let slotsKey = '';
function fillSlots(now) {
  const first = Math.ceil((now + 60e3) / 900e3) * 900e3, key = first + JSON.stringify(S.settings);
  if (key === slotsKey) return;
  slotsKey = key;
  const keep = $('when').value, opts = [`<option value="">${COPY.now}</option>`];
  for (let t = first; t <= now + 24 * 3600e3; t += 900e3) {
    if (inQuiet(S.settings, t)) continue;
    const m = Math.round((t - now) / 60e3);
    opts.push(`<option value="${t}">${hhmm(t)}  ·  in ${m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'}</option>`);
  }
  $('when').innerHTML = opts.join('');
  if ([...$('when').options].some(o => o.value === keep)) $('when').value = keep;
}

// fit the first action into the space above the button
let fitted = '';
function fitAction(text) {
  if (fitted === text) return;
  const el = $('action'), box = el.parentElement;
  el.textContent = text;
  let size = 96;
  el.style.fontSize = size + 'px';
  while (size > 24 && (box.scrollHeight > box.clientHeight || el.scrollWidth > el.clientWidth)) el.style.fontSize = (size -= 4) + 'px';
  fitted = text;
}

let wakeLock = null;
async function wantWake(on) {
  if (on && !wakeLock && 'wakeLock' in navigator) { try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.onrelease = () => { wakeLock = null; }; } catch {} }
  if (!on && wakeLock) { wakeLock.release(); wakeLock = null; }
}

const buzzed = new Set();
const buzz = key => { if (!buzzed.has(key)) { buzzed.add(key); navigator.vibrate?.(300); } };

function render() {
  const now = serverNow(), l = view(now), s = stateOf(l, now);
  for (const id of ['idle', 'armed', 'launch', 'started', 'reentry']) $(id).classList.toggle('on', id === s);
  wantWake(s === 'launch' && !document.hidden && !$('setup').classList.contains('on'));

  if (s === 'idle') {
    fillSlots(now);
    $('commitBtn').disabled = !($('task').value.trim() && $('first').value.trim());
  } else if (s === 'armed') {
    $('armedTask').textContent = l.task;
    $('armedIn').textContent = COPY.armedIn(Math.ceil((l.window_open_at - now) / 60e3));
  } else if (s === 'launch') {
    const total = l.window_seconds * 1000, rem = Math.max(0, windowEnd(l) - now);
    fitAction(l.first_action);
    $('countdown').textContent = mmss(Math.ceil(rem / 1000));
    $('fill').style.transform = `scaleY(${rem / total})`;
    if (now - l.window_open_at < 10e3) buzz(l.id + 'open');
    if (rem <= 60e3 && rem > 50e3) buzz(l.id + 'one');
  } else if (s === 'started') {
    const flash = now - l.started_at < 3000;
    $('flash').style.display = flash ? '' : 'none';
    $('working').style.display = flash ? 'none' : '';
    $('flash').textContent = mmss(l.latency_s) + '.';
    $('startedTask').textContent = l.task;
    $('elapsed').textContent = mmss((now - l.started_at) / 1000);
  } else if (s === 'reentry') {
    $('reAction').textContent = l.first_action;
  }
}

// actions
$('task').oninput = $('first').oninput = render;
$('task').onkeydown = e => { if (e.key === 'Enter') $('first').focus(); };
$('first').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
$('commitBtn').onclick = () => {
  const task = $('task').value.trim(), firstAction = $('first').value.trim();
  if (!task || !firstAction) return;
  document.activeElement?.blur();
  fire({ type: 'commit', id: crypto.randomUUID(), task, firstAction, launchAt: Number($('when').value) || null, modeId: MODE.id, windowSeconds: MODE.windowSeconds });
  $('task').value = $('first').value = $('when').value = '';
};
$('releaseBtn').onclick = () => fire({ type: 'release' });
$('startedBtn').onclick = () => fire({ type: 'started', at: Date.now() }); // device time; the server checks the clock skew
$('doneBtn').onclick = () => fire({ type: 'done' });
$('goBtn').onclick = () => fire({ type: 'go', id: crypto.randomUUID() });
$('dropBtn').onclick = () => fire({ type: 'drop', id: crypto.randomUUID() });

// ---- setup: rule once, times, notifications with a test push that must be tapped, recovery phrase once ----
let step = 'rule';
function openSetup(to) {
  if (to === 'done') return closeSetup(); // finishing a reopened setup just closes it
  step = to;
  $('setup').classList.add('on');
  for (const el of document.querySelectorAll('.step')) el.classList.toggle('on', el.dataset.step === step);
  const st = S.settings || {};
  if (step === 'times') {
    [$('a1').value, $('a2').value, $('a3').value] = st.anchors || ['08:00', '12:00', '18:00'];
    $('qs').value = st.quiet_start || '22:00'; $('qe').value = st.quiet_end || '07:00';
  }
  if (step === 'notify') $('notifyMsg').textContent = '';
  $('againBtn').style.display = 'none';
  $('setupBtn').disabled = false;
  $('setupBtn').textContent = { rule: COPY.setupOk, recover: COPY.setupNext, times: COPY.setupNext, notify: COPY.setupNotify, phrase: COPY.setupDone }[step];
  if (step === 'phrase') kv.get('secret').then(s => { $('phraseOut').textContent = s.match(/.{4}/g).join(' '); });
}
const closeSetup = () => { $('setup').classList.remove('on'); render(); };
const q15 = v => { const [h, m] = (v || '00:00').split(':').map(Number), t = Math.round((h * 60 + m) / 15) * 15 % 1440;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };

async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && S.vapid) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: S.vapid });
  if (sub) await adopt(await post({ op: 'subscribe', sub: sub.toJSON() }));
  return !!sub;
}

async function sendTest() {
  $('notifyMsg').textContent = COPY.setupTapTest;
  $('setupBtn').disabled = true;
  $('againBtn').style.display = '';
  await post({ op: 'test' }).catch(() => {});
}
const tested = () => { if ($('setup').classList.contains('on') && step === 'notify') openSetup(localStorage.getItem('ignition.setup') === 'done' ? 'done' : 'phrase'); };

$('recoverLink').onclick = () => openSetup('recover');
$('againBtn').onclick = sendTest;
$('setupBtn').onclick = async () => {
  try {
    if (step === 'rule') return openSetup('times');
    if (step === 'recover') {
      const secret = $('phrase').value.replace(/[^0-9a-f]/gi, '').toLowerCase();
      if (secret.length !== 64) return;
      await kv.set('secret', secret); localStorage.setItem('ignition.secret', secret);
      const r = await post({ op: 'state' });
      if (r.status !== 200) return;
      await adopt(r);
      localStorage.setItem('ignition.setup', 'done'); // the phrase was already shown on the old phone
      return openSetup('notify');
    }
    if (step === 'times') {
      const r = await post({ op: 'settings', tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        anchors: [q15($('a1').value), q15($('a2').value), q15($('a3').value)], quiet_start: q15($('qs').value), quiet_end: q15($('qe').value) });
      if (r.status !== 200) return;
      await adopt(r);
      return openSetup(localStorage.getItem('ignition.setup') === 'done' && S.subOk ? 'done' : 'notify');
    }
    if (step === 'notify') {
      if ((await Notification.requestPermission()) !== 'granted') { $('notifyMsg').textContent = COPY.setupBlocked; return; }
      if (await subscribe()) await sendTest();
      return;
    }
    if (step === 'phrase') { localStorage.setItem('ignition.setup', 'done'); return closeSetup(); }
  } catch { /* offline: the button stays, tap again */ }
};

// long-press the mode name to reopen setup
let press;
$('modeName').onpointerdown = () => { press = setTimeout(() => openSetup('times'), 600); };
$('modeName').onpointerup = $('modeName').onpointerleave = () => clearTimeout(press);

// ---- boot ----
navigator.serviceWorker?.addEventListener('message', e => { if (e.data === 'tested') tested(); else sync(); });
if (new URLSearchParams(location.search).get('m') === 'tested') { history.replaceState(null, '', './'); setTimeout(tested, 0); }

(async () => {
  let secret = localStorage.getItem('ignition.secret') || (await kv.get('secret'));
  if (!secret) secret = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
  localStorage.setItem('ignition.secret', secret);
  await kv.set('secret', secret);
  const seen = localStorage.getItem('ignition.setup');
  if (seen !== 'done') openSetup(seen === '1' ? 'times' : 'rule'); // '1' = milestone 1 already showed the Started rule
  try {
    await adopt(await post({ op: 'register' }));
    if (Notification.permission === 'granted') await subscribe(); // refresh the subscription on every open
  } catch {}
  sync();
})();

// the interval only repaints; every number is computed from stored timestamps
setInterval(render, 250);
setInterval(() => { if (!document.hidden) sync(); }, 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); render(); });
render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { type: 'module' });
