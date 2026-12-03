// Server calls and the offline event queue, shared by the page and the service worker.
import { kv } from './idb.js';

// The production origin talks to the production server; anything else (local tests) talks to the e2e test branch.
export const API = self.location.origin === 'https://bloodied-fiend.github.io'
  ? 'https://br-still-flower-bcia681w-ignition.compute.c-16.us-east-1.aws.neon.tech/'
  : 'https://br-proud-hall-bc16hg8l-ignition.compute.c-16.us-east-1.aws.neon.tech/';

// skew = device clock minus server clock, measured at the midpoint of each call
export async function post(body) {
  const secret = await kv.get('secret');
  const t0 = Date.now();
  const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  if (b.now) await kv.set('skew', Math.round((t0 + Date.now()) / 2 - b.now));
  return { status: r.status, body: b };
}

// Events are saved before any network call, so a tap made offline (in the app or on a notification) is never lost.
export async function enqueue(ev) {
  await kv.set('queue', [...((await kv.get('queue')) || []), ev]);
}

// Send queued events in order. Returns the last server answer, or null if nothing was sent.
export async function flush() {
  let q = (await kv.get('queue')) || [], last = null;
  while (q.length) {
    try { last = await post({ op: 'event', ev: { ...q[0], skew: await kv.get('skew') } }); }
    catch { break; } // offline: try again on the next open, sync or notification tap
    q = ((await kv.get('queue')) || []).slice(1); // 4xx answers are dropped: they will never succeed
    await kv.set('queue', q);
  }
  return last;
}
