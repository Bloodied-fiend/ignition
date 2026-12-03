// API checks against a deployed function. Claims ownership with a random secret, so point it at a TEST branch only.
// Usage: FN_URL=https://br-<test>-ignition.compute....neon.tech/ node test/server.mjs
import { randomBytes, randomUUID } from 'node:crypto';
const URL_ = process.env.FN_URL;
if (!URL_ || !/br-.*-ignition/.test(URL_)) throw new Error('set FN_URL to a test branch function URL');
const secret = randomBytes(32).toString('hex');
const call = async (body, key = secret) => {
  const r = await fetch(URL_, { method: 'POST', headers: { origin: 'https://bloodied-fiend.github.io', 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const ev = e => call({ op: 'event', ev: e });
const out = []; let fail = 0;
const check = (label, ok, detail = '') => { out.push(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ' :: ' + detail}`); if (!ok) fail++; };
const state = r => r.body?.last?.outcome ?? 'none';

let r = await call({ op: 'register' });
check('register claims owner', r.status === 200 && r.body.vapid?.length > 80, JSON.stringify(r.body));
check('second secret is refused', (await call({ op: 'register' }, randomBytes(32).toString('hex'))).status === 403);
check('bad secret is 401', (await call({ op: 'state' }, 'nope')).status === 401);
const noOrigin = await fetch(URL_, { method: 'POST', headers: { authorization: 'Bearer ' + secret }, body: '{"op":"state"}' });
check('missing origin is 403', noOrigin.status === 403);

check('settings rejects 10-minute anchors', (await call({ op: 'settings', tz: 'America/New_York', anchors: ['08:10', '12:00', '18:00'], quiet_start: '22:00', quiet_end: '07:00' })).status === 400);
check('settings rejects bad tz', (await call({ op: 'settings', tz: 'Mars/Base', anchors: ['08:00', '12:00', '18:00'] })).status === 400);
r = await call({ op: 'settings', tz: 'America/New_York', anchors: ['08:00', '12:00', '18:00'], quiet_start: '22:00', quiet_end: '07:00' });
check('settings saved', r.status === 200 && r.body.settings.anchors?.[1] === '12:00', JSON.stringify(r.body));
check('no subscription yet', r.body.subOk === false);

check('commit rejects 61 chars', (await ev({ type: 'commit', id: randomUUID(), task: 'x'.repeat(61), firstAction: 'Open it' })).status === 400);
const now = r.body.now, slot = Math.ceil((now + 60e3) / 900e3) * 900e3;
check('commit rejects off-grid time', (await ev({ type: 'commit', id: randomUUID(), task: 'T', firstAction: 'A', launchAt: slot + 60e3 })).status === 400);
check('commit rejects >24h', (await ev({ type: 'commit', id: randomUUID(), task: 'T', firstAction: 'A', launchAt: slot + 25 * 3600e3 })).status === 400);

r = await ev({ type: 'commit', id: randomUUID(), task: 'Later task', firstAction: 'Stand up', launchAt: slot });
check('commit later -> armed', state(r) === 'armed', JSON.stringify(r.body));
r = await ev({ type: 'commit', id: randomUUID(), task: 'Second', firstAction: 'X' });
check('second commit while armed is a no-op', state(r) === 'armed' && r.body.last.task === 'Later task');
r = await ev({ type: 'release' });
check('release -> released', state(r) === 'released');

const id = randomUUID();
r = await ev({ type: 'commit', id, task: 'Now task', firstAction: 'Open laptop', windowSeconds: 1 });
check('commit now -> open, server window length', state(r) === 'open' && r.body.last.window_seconds === 600, JSON.stringify(r.body?.last));
check('server stamps window open', Math.abs(r.body.last.window_open_at - Date.now()) < 10e3);
r = await ev({ type: 'started', at: Date.now() - 2000, skew: 200 });
check('offline-style started accepted with tap time', state(r) === 'started' && r.body.last.latency_s <= 2, JSON.stringify(r.body?.last));
r = await ev({ type: 'hold', yes: true });
check('hold yes sets held', r.body.last.held === true);
r = await ev({ type: 'done' });
check('done sets done_at', r.body.last.done_at > 0);

r = await call({ op: 'test' });
check('test push with no subscription is skipped', r.body.test === 'skipped', JSON.stringify(r.body));
r = await call({ op: 'subscribe', sub: { endpoint: 'http://evil', keys: { p256dh: 'a', auth: 'b' } } });
check('non-https subscription refused', r.status === 400);

console.log(out.join('\n'));
console.log(fail ? `${fail} failed` : 'all passed');
process.exitCode = fail ? 1 : 0;
