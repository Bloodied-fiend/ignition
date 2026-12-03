import { transition, stateOf, windowEnd } from './loop.js';
import { COPY } from './copy.js';
import MODE from './modes/standard.js';

// shortcut: launches live in localStorage on this phone only; milestone 2 moves them to the server.
const KEY = 'ignition.launches';
let launches = JSON.parse(localStorage.getItem(KEY) || '[]');
const last = () => launches[launches.length - 1] ?? null;
const $ = id => document.getElementById(id);

function apply({ rows }) {
  for (const r of rows) {
    const i = launches.findIndex(l => l.id === r.id);
    if (i < 0) launches.push(r); else launches[i] = r;
  }
  if (rows.length) localStorage.setItem(KEY, JSON.stringify(launches.slice(-2000)));
  return rows.length;
}
function fire(ev) { apply(transition(last(), ev, Date.now())); render(); }
function settle() { const now = Date.now(); while (apply(transition(last(), { type: 'tick' }, now))); }

const mmss = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`; };
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// static copy
document.documentElement.style.setProperty('--accent', MODE.accent);
$('task').placeholder = COPY.taskPlaceholder;
$('first').placeholder = COPY.actionPlaceholder;
$('modeName').textContent = MODE.name;
for (const [id, k] of [['commitBtn', 'commit'], ['releaseBtn', 'release'], ['startedBtn', 'started'], ['doneBtn', 'done'],
  ['goBtn', 'go'], ['dropBtn', 'drop'], ['reTitle', 'reentryTitle'], ['setupStarted', 'setupStarted'], ['setupInstall', 'setupInstall'], ['setupBtn', 'setupOk']]) $(id).textContent = COPY[k];

// launch time: Now, then 15-minute steps for 24 hours
let slotsFrom = 0;
function fillSlots(now) {
  const first = Math.ceil((now + 60e3) / 900e3) * 900e3;
  if (first === slotsFrom) return;
  slotsFrom = first;
  const keep = $('when').value;
  const opts = [`<option value="">${COPY.now}</option>`];
  for (let t = first; t <= now + 24 * 3600e3; t += 900e3) {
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
  settle();
  const now = Date.now(), l = last(), s = stateOf(l, now);
  for (const id of ['idle', 'armed', 'launch', 'started', 'reentry']) $(id).classList.toggle('on', id === s);
  wantWake(s === 'launch' && !document.hidden);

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
$('startedBtn').onclick = () => fire({ type: 'started', at: Date.now() });
$('doneBtn').onclick = () => fire({ type: 'done' });
$('goBtn').onclick = () => fire({ type: 'go', id: crypto.randomUUID() });
$('dropBtn').onclick = () => fire({ type: 'drop', id: crypto.randomUUID() });

// one-time setup: says what Started means, once
if (!localStorage.getItem('ignition.setup')) $('setup').classList.add('on');
$('setupBtn').onclick = () => { localStorage.setItem('ignition.setup', '1'); $('setup').classList.remove('on'); };

// the interval only repaints; every number is computed from stored timestamps
setInterval(render, 250);
document.addEventListener('visibilitychange', render);
render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
