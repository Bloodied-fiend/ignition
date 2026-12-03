// One test per row of the spec's Transitions table. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transition, stateOf, REENTRY_SECONDS, STARTED_TTL_MS } from '../loop.js';

const T = 1_000_000;
const commit = (launchAt = null) => ({ type: 'commit', id: 'a', task: 'Write', firstAction: 'Open laptop', modeId: 'standard', windowSeconds: 600, launchAt });
const run = (last, ev, now) => transition(last, ev, now);
const types = r => r.effects.map(e => e.event || e.push || e.type);

const open = run(null, commit(), T).rows[0];
const reOpen = run({ ...open, outcome: 'missed' }, { type: 'go', id: 'b' }, T + 700e3).rows[0];

test('Idle + commit now -> Launch', () => {
  const r = run(null, commit(), T);
  assert.equal(stateOf(r.rows[0], T), 'launch');
  assert.equal(r.rows[0].window_open_at, T);
  assert.deepEqual(types(r), ['commit', 'ladder']);
});

test('Idle + commit later -> Armed', () => {
  const r = run(null, commit(T + 900e3), T);
  assert.equal(stateOf(r.rows[0], T), 'armed');
  assert.deepEqual(types(r), ['commit', 'window-open']);
});

test('Armed + launch time reached -> Launch', () => {
  const armed = run(null, commit(T + 900e3), T).rows[0];
  assert.equal(run(armed, { type: 'tick' }, T + 899e3).rows.length, 0);
  const r = run(armed, { type: 'tick' }, T + 900e3);
  assert.equal(stateOf(r.rows[0], T + 900e3), 'launch');
  assert.deepEqual(types(r), ['ladder']);
});

test('Armed + release -> Idle, no metric', () => {
  const armed = run(null, commit(T + 900e3), T).rows[0];
  const r = run(armed, { type: 'release' }, T + 1);
  assert.equal(r.rows[0].outcome, 'released');
  assert.equal(r.rows[0].latency_s, null);
  assert.equal(stateOf(r.rows[0], T + 1), 'idle');
  assert.deepEqual(types(r), ['released', 'cancel-pushes']);
});

test('Hold check Yes/No sets held while started', () => {
  const s = run(open, { type: 'started' }, T + 5e3).rows[0];
  assert.equal(run(s, { type: 'hold', yes: true }, T + 605e3).rows[0].held, true);
  assert.equal(run(s, { type: 'hold', yes: false }, T + 605e3).rows[0].held, false);
  assert.equal(stateOf(run(s, { type: 'hold', yes: true }, T + 605e3).rows[0], T + 605e3), 'started');
});

test('Launch + started -> Started, latency recorded', () => {
  const r = run(open, { type: 'started', at: T + 108e3 }, T + 110e3);
  assert.equal(r.rows[0].latency_s, 108);
  assert.equal(stateOf(r.rows[0], T + 110e3), 'started');
  assert.deepEqual(types(r), ['started', 'cancel-pushes', 'hold-check']);
});

test('Launch + window expires -> Re-entry, miss recorded', () => {
  assert.equal(run(open, { type: 'tick' }, T + 599e3).rows.length, 0);
  const r = run(open, { type: 'tick' }, T + 600e3);
  assert.equal(r.rows[0].outcome, 'missed');
  assert.equal(stateOf(r.rows[0], T + 600e3), 'reentry');
  assert.deepEqual(types(r), ['missed', 'reentry-offer']);
});

test('Started tap after window end is ignored', () => {
  assert.equal(run(open, { type: 'started', at: T + 600e3 }, T + 601e3).rows.length, 0);
});

test('Re-entry + go -> 2-minute re-entry launch', () => {
  assert.equal(reOpen.kind, 'reentry');
  assert.equal(reOpen.parent_id, 'a');
  assert.equal(reOpen.window_seconds, REENTRY_SECONDS);
  assert.equal(reOpen.first_action, 'Open laptop');
  assert.equal(stateOf(reOpen, T + 700e3), 'launch');
});

test('Re-entry + drop -> Idle, dropped recorded', () => {
  const r = run({ ...open, outcome: 'missed' }, { type: 'drop', id: 'c' }, T + 700e3);
  assert.equal(r.rows[0].outcome, 'dropped');
  assert.equal(stateOf(r.rows[0], T + 700e3), 'idle');
});

test('Re-entry launch + started -> Started, return recorded', () => {
  const r = run(reOpen, { type: 'started' }, T + 760e3);
  assert.equal(stateOf(r.rows[0], T + 760e3), 'started');
  assert.deepEqual(types(r), ['record', 'return']);
});

test('Re-entry launch + expires -> Idle, nothing recorded, no witness', () => {
  const r = run(reOpen, { type: 'tick' }, T + 700e3 + 120e3);
  assert.equal(r.rows[0].outcome, 'expired');
  assert.equal(stateOf(r.rows[0], T + 820e3), 'idle');
  assert.deepEqual(r.effects, []);
});

test('Started + done -> Idle with done time; 12 hours -> Idle', () => {
  const s = run(open, { type: 'started' }, T + 5e3).rows[0];
  const r = run(s, { type: 'done' }, T + 60e3);
  assert.equal(r.rows[0].done_at, T + 60e3);
  assert.equal(stateOf(r.rows[0], T + 60e3), 'idle');
  assert.equal(stateOf(s, T + 5e3 + STARTED_TTL_MS), 'idle');
});

test('No cancel from Launch', () => {
  assert.equal(run(open, { type: 'release' }, T + 1).rows.length, 0);
  assert.equal(run(open, { type: 'commit' }, T + 1).rows.length, 0);
});
