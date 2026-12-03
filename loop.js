// The whole app is this state machine. Pure: no DOM, no storage, no clock.
// State is derived from the newest launch row; transition() returns rows to upsert and side effects.
export const REENTRY_SECONDS = 120;
export const STARTED_TTL_MS = 12 * 3600 * 1000;

export function stateOf(l, now) {
  if (!l) return 'idle';
  switch (l.outcome) {
    case 'armed': return 'armed';
    case 'open': return 'launch';
    case 'missed': return 'reentry';
    case 'started': return !l.done_at && now < l.started_at + STARTED_TTL_MS ? 'started' : 'idle';
    default: return 'idle'; // released, dropped, expired
  }
}

export const windowEnd = l => l.window_open_at + l.window_seconds * 1000;

const out = (rows = [], effects = []) => ({ rows, effects });

export function transition(last, ev, now) {
  const state = stateOf(last, now);

  if (state === 'idle') {
    if (ev.type !== 'commit') return out();
    const at = ev.launchAt && ev.launchAt > now ? ev.launchAt : now;
    const later = at > now;
    return out([{
      id: ev.id, task: ev.task, first_action: ev.firstAction, private: !!ev.private,
      kind: 'normal', parent_id: null, mode_id: ev.modeId, window_seconds: ev.windowSeconds,
      committed_at: now, window_open_at: at, started_at: null, latency_s: null,
      ghost_at_open_s: null, held: null, done_at: null, outcome: later ? 'armed' : 'open',
    }], [{ type: 'witness', event: 'commit' }, { type: 'schedule', push: later ? 'window-open' : 'ladder' }]);
  }

  if (state === 'armed') {
    if (ev.type === 'release') return out([{ ...last, outcome: 'released' }], [{ type: 'witness', event: 'released' }, { type: 'cancel-pushes' }]);
    if (ev.type === 'tick' && now >= last.window_open_at) return out([{ ...last, outcome: 'open' }], [{ type: 'schedule', push: 'ladder' }]);
    return out();
  }

  if (state === 'launch') {
    const reentry = last.kind === 'reentry';
    if (ev.type === 'started') {
      const at = ev.at ?? now;
      if (at >= windowEnd(last)) return out(); // tap after the window closed doesn't count
      const row = { ...last, outcome: 'started', started_at: at, latency_s: Math.max(0, Math.round((at - last.window_open_at) / 1000)) };
      return reentry
        ? out([row], [{ type: 'record', what: 'return' }, { type: 'witness', event: 'return' }])
        : out([row], [{ type: 'witness', event: 'started' }, { type: 'cancel-pushes' }, { type: 'schedule', push: 'hold-check' }]);
    }
    if (ev.type === 'tick' && now >= windowEnd(last)) {
      return reentry
        ? out([{ ...last, outcome: 'expired' }]) // misses never chain
        : out([{ ...last, outcome: 'missed' }], [{ type: 'witness', event: 'missed' }, { type: 'push', push: 'reentry-offer' }]);
    }
    return out();
  }

  if (state === 'reentry') {
    if (ev.type !== 'go' && ev.type !== 'drop') return out();
    const go = ev.type === 'go';
    return out([{
      id: ev.id, task: last.task, first_action: last.first_action, private: last.private,
      kind: 'reentry', parent_id: last.id, mode_id: last.mode_id, window_seconds: REENTRY_SECONDS,
      committed_at: now, window_open_at: now, started_at: null, latency_s: null,
      ghost_at_open_s: null, held: null, done_at: null, outcome: go ? 'open' : 'dropped',
    }]);
  }

  if (state === 'started' && ev.type === 'done') return out([{ ...last, done_at: now }]);
  if (state === 'started' && ev.type === 'hold') return out([{ ...last, held: !!ev.yes }]); // hold-check push answer
  return out();
}
