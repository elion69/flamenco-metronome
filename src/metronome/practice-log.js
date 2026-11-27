// practice-log.js: turns start/stop of the click into practice sessions, and hands each finished
// session (over 60 s of playing) to the shared activity log used by the Interval Timer and the
// Counter. Pure apart from the injected store (localStorage-like) and emit().
//
// A session opens on the first start. Stops pause it. It closes when the click has been stopped
// for `gapMs` (5 min), when you press End session, or on the next launch if the app was closed.
import { sessionEvent } from '../activity/activity-core.js';

const OPEN_KEY = 'metronome.open-session.v1';
const HISTORY_KEY = 'metronome.history.v1';
const HISTORY_MAX = 1000;

export function createPracticeLog({
  store = globalThis.localStorage,
  emit = () => {},
  now = () => Date.now(),
  gapMs = 5 * 60_000,
  minActiveS = 60,
  tz,
} = {}) {
  let open = read(OPEN_KEY, null);
  // The click can't be playing at launch. A session still marked as playing was cut off when the
  // app closed: count it up to the last moment it was seen, then treat it as stopped there.
  if (open && open.runStart != null) {
    open.activeMs += Math.max(0, open.lastSeen - open.runStart);
    open.runStart = null;
    open.lastStop = open.lastSeen;
    write(OPEN_KEY, open);
  }

  function read(key, fallback) {
    try { const v = store?.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  }
  function write(key, value) {
    try {
      if (value == null) store?.removeItem(key);
      else store?.setItem(key, JSON.stringify(value));
    } catch { /* storage full: this run still logs */ }
  }
  function saveOpen() { write(OPEN_KEY, open); }

  function track(s, snap) {
    const bpm = Math.round(snap.bpm);
    s.bpmEnd = bpm;
    s.bpmMin = s.bpmMin == null ? bpm : Math.min(s.bpmMin, bpm);
    s.bpmMax = s.bpmMax == null ? bpm : Math.max(s.bpmMax, bpm);
    s.mode = snap.mode;
    s.meter = snap.meter;
    s.subdivision = snap.subdivision;
    if (snap.palo) {
      s.palo = snap.palo;
      if (!s.palos.includes(snap.palo)) s.palos.push(snap.palo);
    }
    if (snap.preset) s.preset = snap.preset;
    s.lastSeen = now();
  }

  /** The click started. snap = { bpm, mode, meter, palo, subdivision, preset, label } */
  function start(snap) {
    const t = now();
    if (open && open.runStart == null && t - (open.lastStop ?? open.lastSeen) > gapMs) close(open.lastStop ?? open.lastSeen);
    if (!open) {
      open = {
        startedMs: t, activeMs: 0, runStart: t, lastStop: null, lastSeen: t,
        bpmStart: Math.round(snap.bpm), bpmEnd: null, bpmMin: null, bpmMax: null,
        palos: [], label: snap.label || '', preset: snap.preset || '',
      };
    } else if (open.runStart == null) {
      open.runStart = t;
    }
    track(open, snap);
    saveOpen();
  }

  /** Call at each bar while playing. Cheap: only saves every 15 s (or when forced). */
  function update(snap) {
    if (!open || open.runStart == null) return;
    track(open, snap);
    if (snap.force || open.lastSeen - (open.savedAt || 0) > 15_000) {
      open.savedAt = open.lastSeen;
      saveOpen();
    }
  }

  function stop(snap) {
    if (!open || open.runStart == null) return;
    const t = now();
    if (snap) track(open, snap);
    open.activeMs += t - open.runStart;
    open.runStart = null;
    open.lastStop = t;
    open.lastSeen = t;
    saveOpen();
  }

  /** Close a session that has gone quiet, or one left open by a closed app. Call on launch and every minute. */
  function tick() {
    if (!open) return null;
    const t = now();
    if (open.runStart != null) {
      // Still marked as playing. If nothing was seen for a while, the app was closed mid-play.
      if (t - open.lastSeen > gapMs) {
        open.activeMs += Math.max(0, open.lastSeen - open.runStart);
        open.runStart = null;
        open.lastStop = open.lastSeen;
        return close(open.lastSeen);
      }
      return null;
    }
    if (t - open.lastStop > gapMs) return close(open.lastStop);
    return null;
  }

  /** End session now (button). Stops counting if the click is still going. */
  function endNow(snap) {
    if (!open) return null;
    if (open.runStart != null) stop(snap);
    return close(open.lastStop ?? now());
  }

  function close(endMs) {
    const s = open;
    open = null;
    saveOpen();
    if (!s) return null;
    const activeS = Math.round(s.activeMs / 1000);
    if (activeS < minActiveS) return null; // a quick start-and-stop is not a practice session
    const ev = sessionEvent({
      app: 'metronome',
      workout: s.preset || s.label || labelFor(s),
      mode: s.mode,
      startedMs: s.startedMs,
      endedMs: endMs,
      pausedMs: Math.max(0, endMs - s.startedMs - s.activeMs),
      completed: true,
      extra: {
        palo: s.palo || null,
        palos: s.palos,
        meter: s.meter || null,
        subdivision: s.subdivision || null,
        bpm_start: s.bpmStart,
        bpm_end: s.bpmEnd,
        bpm_min: s.bpmMin,
        bpm_max: s.bpmMax,
        preset: s.preset || null,
        source: 'auto',
      },
    }, { tz });
    const history = read(HISTORY_KEY, []);
    history.push(ev);
    write(HISTORY_KEY, history.slice(-HISTORY_MAX));
    emit(ev);
    return ev;
  }

  return {
    start, update, stop, tick, endNow,
    history: () => read(HISTORY_KEY, []),
    openSession: () => (open ? { ...open, activeMs: open.activeMs + (open.runStart != null ? now() - open.runStart : 0) } : null),
  };
}

export function labelFor(s) {
  if (s.mode === 'compas' && s.palo) return s.palo;
  return s.meter || 'practice';
}

/** Minutes practised on a given activity day, from history plus the open session. */
export function minutesOn(history, day, open = null, dayOfOpen = null) {
  let ms = 0;
  for (const e of history) if (e.day === day) ms += (e.active_s || 0) * 1000;
  if (open && dayOfOpen === day) ms += open.activeMs;
  return Math.round(ms / 60_000);
}

/** Best (highest) BPM reached under a preset name. */
export function bestBpm(history, preset) {
  let best = null;
  for (const e of history) if (e.preset === preset && e.bpm_max != null) best = best == null ? e.bpm_max : Math.max(best, e.bpm_max);
  return best;
}

const CSV_COLS = ['day', 'started_at', 'ended_at', 'active_s', 'mode', 'palo', 'meter', 'subdivision', 'bpm_start', 'bpm_end', 'bpm_min', 'bpm_max', 'preset', 'id'];

export function toCsv(history) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [CSV_COLS.join(','), ...history.map((e) => CSV_COLS.map((c) => esc(e[c])).join(','))].join('\n');
}

/** Plain lines for copying into a note or a chat. */
export function toText(history, { names = {} } = {}) {
  return history.map((e) => {
    const what = e.mode === 'compas' ? (names[e.palo] || e.palo) : (e.meter === 'plain' ? 'plain click' : e.meter);
    const range = e.bpm_min === e.bpm_max ? `${e.bpm_max} BPM` : `${e.bpm_min}-${e.bpm_max} BPM`;
    const mins = Math.max(1, Math.round((e.active_s || 0) / 60));
    const start = String(e.started_at || '').slice(11, 16);
    const end = String(e.ended_at || '').slice(11, 16);
    return `- ${e.day} ${start}-${end}: ${what}, ${range}, ${mins} min${e.preset ? ` (${e.preset})` : ''}`;
  }).join('\n');
}
