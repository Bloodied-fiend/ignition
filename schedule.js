// Pure push scheduling and local-time helpers, shared by the server and the client. No clock, no I/O.
export const MIN = 60e3;
export const HOLD_CHECK_MS = 10 * MIN;
export const HEADS_UP_MS = 5 * MIN;
export const LADDER = [0.3, 0.6, 0.9];

// Every push a commit can ever need, materialized at commit time (rows that turn out moot are skipped at send time).
export function pushPlan(l) {
  const T = l.window_open_at, W = l.window_seconds * 1000, rows = [];
  if (l.outcome === 'armed' && T - HEADS_UP_MS > l.committed_at) rows.push({ kind: 'heads-up', send_at: T - HEADS_UP_MS });
  rows.push({ kind: 'window-open', send_at: T });
  LADDER.forEach((f, i) => rows.push({ kind: `ladder-${i + 1}`, send_at: T + Math.round(f * W) }));
  rows.push({ kind: 'reentry-offer', send_at: T + W });
  return rows;
}

// Offset of `tz` from UTC at instant t, in ms (positive east of UTC).
export function tzOffset(tz, t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
export const localMinutes = (tz, t) => { const d = new Date(t + tzOffset(tz, t)); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

export function inQuiet(settings, t) {
  if (!settings?.quiet_start || !settings?.quiet_end) return false;
  const m = localMinutes(settings.tz, t), a = hm(settings.quiet_start), b = hm(settings.quiet_end);
  return a <= b ? m >= a && m < b : m >= a || m < b; // overnight ranges wrap
}

// Anchor instants in [from, to], one per anchor per local day. DST gap times shift by the gap; that's fine for a prompt.
export function anchorsBetween(settings, from, to) {
  if (!settings?.tz || !settings.anchors?.length) return [];
  const out = [];
  for (let day = from - 86400e3; day <= to + 86400e3; day += 86400e3) {
    const d = new Date(day + tzOffset(settings.tz, day));
    for (const a of settings.anchors) {
      const wall = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + hm(a) * MIN;
      let t = wall - tzOffset(settings.tz, wall);
      t = wall - tzOffset(settings.tz, t);
      if (t >= from && t <= to && !out.includes(t)) out.push(t);
    }
  }
  return out.sort((a, b) => a - b);
}

export const validHm = s => typeof s === 'string' && /^([01]\d|2[0-3]):(00|15|30|45)$/.test(s);
export function validTz(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return typeof tz === 'string'; } catch { return false; } }
