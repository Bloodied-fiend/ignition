# Milestone 2 plan: server, pushes, setup

Spec: `C:\Users\Fiend\.claude\uploads\200961f6-7e90-4e90-af8a-bd5a07b9b536\2ae0bc3e-Ignition_build_spec_for_Claude_Code.md` (sections Notifications, Data, Constraints).
Owner decisions: host = Neon (new project `ignition`, free plan), phone = Android (Chrome PWA).
Existing: M1 is a client-only PWA on GitHub Pages (`S:\projects\ignition`), state machine in `loop.js` (pure, 13 tests).
Reuse: `S:\projects\ascend\backend\push.mjs` (dependency-free Web Push, VAPID + aes128gcm) and Ascend's fetch-based Neon HTTP SQL helper + esbuild/zip deploy (`S:\projects\ascend\backend`).

## Neon limits that shape this (verified 2026-12-03 in neon.com docs)
- Scheduled Function Triggers: 5-field UTC cron, finest = once per minute. Spec says a once-a-minute job is too coarse.
- Function `waitUntil` work may run up to 15 min after the response. Functions are long-running; eviction possible (SIGINT, 5 s).
- Free plan per project: 100 CU-hours Postgres (= 400 h at 0.25 CU; scale-to-zero after 5 min idle, can't change);
  Functions 10 active + 400 waiting capacity-hours, 1M invocations.

## Scheduler design ("pump")
- One schedule trigger, cron `*/15 * * * *` (launch slots are on 15-minute boundaries; anchors also restricted to 15-min steps).
- Each tick: `pump(until = next 15-min boundary)` in `waitUntil`, respond immediately.
  pump = select `scheduled_pushes` where `sent_at is null and cancelled_at is null and send_at < until and send_at > now - 2 min`
  (grace so an evicted pump's due item still goes out late, not never) → `setTimeout` to each `send_at` →
  atomic claim `update ... set sent_at = now() where id = $1 and sent_at is null and cancelled_at is null returning *`
  → re-check the "sent only if" state condition → send. Exit when nothing is pending (no idle sleeping).
- Any API request that inserts pushes due before the next boundary also runs `pump` in `waitUntil` (duplicates are safe due to the claim).
- Anchor prompts: pump computes the anchor instants in the window from `settings` (IANA zone) and inserts them with
  `insert ... on conflict (kind, send_at) do nothing`, then treats them like any other row. If state is Re-entry at an anchor,
  the anchor sends the re-entry offer text instead (spec: re-entry offer "again at the next anchor").
- Postgres cost: each tick wakes the DB → ~5 of every 15 min awake ≈ 240 h/month ≈ 60 CU-hours (<100). Idle ticks don't sleep the function.
- Time-based state changes (armed→open at launch time, open→missed at window end) are applied by `settle()` (loop tick events)
  on every request and in pump before checking send conditions. Server stamps window opens.

## Push schedule (computed from mode window W; all rows in `scheduled_pushes`, same notification tag)
- Commit later: heads-up at T-5 min (if T-5 > now), window-open at T.
- Window open (commit now or at T): ladder at 30/60/90 % of W; reentry-offer at T+W (only if state Re-entry).
- Started: cancel remaining rows for the launch; hold-check at started+10 min (Yes/No actions; Yes sets `held`).
- Go (re-entry launch, 2 min): ladder at 30/60/90 % (spec doesn't forbid; same rule "still not started"). No expiry push (misses never chain).
- Quiet hours: rows inside quiet hours are skipped at send time; the client launch-time picker hides quiet-hour slots, server rejects them.

## API (one Neon Function `ignition`, POST JSON, CORS for https://bloodied-fiend.github.io)
- `register {secret}` → first call ever claims the single owner (stores sha256); later calls with an unknown secret are refused.
  Recovery phrase = the secret encoded as words, shown once in setup; entering it on a new phone re-registers that phone.
- `state` → `{now, launch (newest row), settings, subOk}`; client derives the screen with the same `loop.js`. Clock offset recorded per call.
- `event {type, ...}` → server runs `transition(last, ev, now)` from shared `loop.js`, upserts rows, executes effects
  (schedule/cancel pushes; witness effects ignored until M4). Offline Started: client sends its stored tap time `at`;
  accepted if the device clock was within 5 s of the server at last sync, else the server's receive time is used.
- `subscribe {subscription}` (every app open), `settings {anchors, quiet, tz}`, `test-push` (setup), `ack-test`.
- Dead subscription (404/410) → mark `push_subscriptions.last_ok_at` null; next `state` returns `subOk:false` → client shows the setup test-push step.

## Client changes
- Same screens; source of truth moves to the server. Local copy kept for instant render and offline Started.
- SW: `push` → showNotification(tag `ignition`, renotify, actions per kind: Started on window-open/ladder; Yes/No on hold-check);
  `notificationclick` → action → POST event with the device secret (secret stored in IndexedDB so the SW can read it) and no window;
  body tap → focus/open the app.
- Setup (first run, reopened by long-press on mode name): Started rule (exists), anchors ×3 (15-min steps), quiet start/end,
  notification permission, test push that must be tapped before setup finishes, recovery phrase shown once.

## Tests
- Existing `loop.js` tests stay. New pure `schedule.js` (pushes for a launch + window + quiet hours + anchors in a window, tz-aware) with unit tests.
- `e2e.mjs` extended against a deployed branch. Exit test is on the phone: locked phone, window opens, ladder arrives, window expires, re-entry offer arrives.
