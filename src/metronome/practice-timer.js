// practice-timer.js: countdown block or count-up stopwatch. Pure functions on a plain object,
// so it can be saved and survive a reload.
//
// t = { mode: 'down' | 'up', durationMs, accMs, since: ms | null, firedEnd: boolean, rounds: number }
// rounds counts the blocks already finished when the countdown repeats.
// over: true once a countdown has passed zero and keeps counting (overtime).

export function newTimer(mode = 'down', minutes = 10) {
  return { mode, durationMs: Math.round(minutes * 60_000), accMs: 0, since: null, firedEnd: false, rounds: 0, over: false };
}

export function elapsedMs(t, now) {
  return t.accMs + (t.since != null ? Math.max(0, now - t.since) : 0);
}

export function isRunning(t) {
  return t.since != null;
}

export function start(t, now) {
  if (t.since != null) return t;
  if (t.mode === 'down' && !t.over && elapsedMs(t, now) >= t.durationMs) return { ...reset(t), since: now };
  return { ...t, since: now };
}

export function pause(t, now) {
  if (t.since == null) return t;
  return { ...t, accMs: elapsedMs(t, now), since: null };
}

export function reset(t) {
  return { ...t, accMs: 0, since: null, firedEnd: false, rounds: 0, over: false };
}

export function setMinutes(t, minutes) {
  return { ...reset(t), durationMs: Math.round(Math.max(0.25, minutes) * 60_000) };
}

export function setMode(t, mode) {
  return { ...reset(t), mode };
}

/**
 * What the clock shows. For a countdown, `finished` turns true once, at zero;
 * the caller marks it handled with markFired so the chime only sounds once.
 */
export function read(t, now) {
  const el = elapsedMs(t, now);
  if (t.mode === 'up') return { ms: el, elapsedMs: el, finished: false, running: isRunning(t), mode: 'up' };
  const remaining = Math.max(0, t.durationMs - el);
  const overMs = t.over ? Math.max(0, el - t.durationMs) : 0;
  return {
    ms: t.over ? overMs : remaining,
    overMs,
    over: !!t.over,
    elapsedMs: Math.min(el, t.durationMs),
    finished: remaining === 0 && !t.firedEnd,
    done: remaining === 0 && !t.over,
    running: isRunning(t),
    mode: 'down',
    progress: t.durationMs ? Math.min(1, el / t.durationMs) : 0,
  };
}

/** Stop at zero and remember the end was handled. */
export function markFired(t, now) {
  return { ...pause(t, now), accMs: t.durationMs, firedEnd: true };
}

/** Overtime: the end was handled (chimed) but the clock keeps running and counts past zero. */
export function startOver(t) {
  return { ...t, firedEnd: true, over: true };
}

/**
 * Repeat: the finished block starts over by itself. Any time already past zero counts toward
 * the new block, so blocks stay exactly the set length end to end (no drift from the check rate).
 */
export function repeat(t, now) {
  const over = Math.max(0, elapsedMs(t, now) - t.durationMs);
  return { ...t, accMs: Math.min(over, t.durationMs), since: now, firedEnd: false, rounds: (t.rounds || 0) + 1 };
}

/** 9:05, 59:59, 1:02:03. Countdowns round up so 0:00 means done. */
export function formatClock(ms, { roundUp = false } = {}) {
  const totalS = roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
  const h = Math.floor(totalS / 3600);
  const m = Math.floor((totalS % 3600) / 60);
  const s = totalS % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
