import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushPlan, inQuiet, anchorsBetween, localMinutes, validHm } from '../schedule.js';

const T = Date.UTC(2026, 11, 3, 15, 0); // 10:00 New York
const NY = { tz: 'America/New_York', anchors: ['08:00', '12:00', '18:00'], quiet_start: '22:00', quiet_end: '07:00' };

test('commit now: window-open, ladder at 30/60/90%, re-entry at expiry', () => {
  const rows = pushPlan({ outcome: 'open', committed_at: T, window_open_at: T, window_seconds: 600 });
  assert.deepEqual(rows.map(r => [r.kind, (r.send_at - T) / 1000]),
    [['window-open', 0], ['ladder-1', 180], ['ladder-2', 360], ['ladder-3', 540], ['reentry-offer', 600]]);
});

test('commit later adds heads-up 5 min before; none if too close', () => {
  assert.equal(pushPlan({ outcome: 'armed', committed_at: T, window_open_at: T + 15 * 60e3, window_seconds: 600 })[0].kind, 'heads-up');
  assert.equal(pushPlan({ outcome: 'armed', committed_at: T, window_open_at: T + 4 * 60e3, window_seconds: 600 })[0].kind, 'window-open');
});

test('quiet hours wrap overnight in local time', () => {
  assert.equal(localMinutes(NY.tz, T), 600);
  assert.equal(inQuiet(NY, T), false);
  assert.equal(inQuiet(NY, Date.UTC(2026, 11, 4, 3, 30)), true);   // 22:30 local
  assert.equal(inQuiet(NY, Date.UTC(2026, 11, 4, 11, 30)), true);  // 06:30 local
  assert.equal(inQuiet(NY, Date.UTC(2026, 11, 4, 12, 0)), false);  // 07:00 local
});

test('anchors land on local wall time, across DST', () => {
  const got = anchorsBetween(NY, T, T + 86400e3).map(t => new Date(t).toISOString());
  assert.deepEqual(got, ['2026-12-03T17:00:00.000Z', '2026-12-03T23:00:00.000Z', '2026-12-04T13:00:00.000Z']);
  const summer = Date.UTC(2026, 6, 1, 0, 0);
  assert.equal(new Date(anchorsBetween(NY, summer, summer + 86400e3)[0]).toISOString(), '2026-07-01T12:00:00.000Z'); // 08:00 EDT
});

test('time validation is 15-minute steps', () => {
  assert.equal(validHm('08:15'), true);
  assert.equal(validHm('08:10'), false);
  assert.equal(validHm('24:00'), false);
});
