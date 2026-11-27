// tempo.js: tempo markings and the tap-tempo estimator. Pure: no DOM, no audio, no storage.

export const BPM_MIN = 20;
export const BPM_MAX = 360;

// Classical markings, as contiguous bands (sources differ by a few BPM at the edges;
// these follow the common modern metronome table).
export const MARKINGS = [
  { name: 'Larghissimo', min: 0, max: 24 },
  { name: 'Grave', min: 25, max: 39 },
  { name: 'Largo', min: 40, max: 49 },
  { name: 'Lento', min: 50, max: 59 },
  { name: 'Adagio', min: 60, max: 71 },
  { name: 'Adagietto', min: 72, max: 75 },
  { name: 'Andante', min: 76, max: 107 },
  { name: 'Moderato', min: 108, max: 113 },
  { name: 'Allegretto', min: 114, max: 119 },
  { name: 'Allegro', min: 120, max: 155 },
  { name: 'Vivace', min: 156, max: 167 },
  { name: 'Presto', min: 168, max: 199 },
  { name: 'Prestissimo', min: 200, max: Infinity },
];

export function clampBpm(bpm) {
  const n = Math.round(Number(bpm));
  if (!Number.isFinite(n)) return 120;
  return Math.min(BPM_MAX, Math.max(BPM_MIN, n));
}

/** The marking name for a BPM (rounded first, so 75.6 reads as Andante). */
export function markingFor(bpm) {
  const n = Math.round(Number(bpm));
  for (const m of MARKINGS) if (n >= m.min && n <= m.max) return m.name;
  return MARKINGS[0].name;
}

/** Seconds per beat. */
export function secondsPerBeat(bpm) {
  return 60 / clampBpm(bpm);
}

/**
 * Tap tempo. Reading starts on the 2nd tap; it averages the last `window` intervals,
 * drops an interval that is under half or over double the median of the others (a missed
 * or doubled tap), and starts over after a gap longer than `resetMs`.
 */
export function createTapTempo({ window = 4, resetMs = 2000 } = {}) {
  let taps = [];

  function tap(ms) {
    const last = taps[taps.length - 1];
    if (last != null && (ms - last > resetMs || ms <= last)) taps = [];
    taps.push(ms);
    if (taps.length > window + 1) taps = taps.slice(-(window + 1));
    return reading();
  }

  function intervals() {
    const out = [];
    for (let i = 1; i < taps.length; i += 1) out.push(taps[i] - taps[i - 1]);
    return out;
  }

  function reading() {
    let iv = intervals();
    if (!iv.length) return { bpm: null, taps: taps.length };
    if (iv.length >= 3) {
      const sorted = [...iv].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const kept = iv.filter((x) => x >= median / 2 && x <= median * 2);
      if (kept.length) iv = kept;
    }
    const mean = iv.reduce((s, x) => s + x, 0) / iv.length;
    return { bpm: clampBpm(60000 / mean), exact: 60000 / mean, taps: taps.length };
  }

  return {
    tap,
    reset() { taps = []; },
    count: () => taps.length,
    lastTap: () => taps[taps.length - 1] ?? null,
  };
}
