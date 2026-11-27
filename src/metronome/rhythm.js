// rhythm.js: meters, subdivisions and the per-beat click list. Pure.
//
// Levels: 0 = muted, 1 = normal, 2 = accent, 3 = strong.
// A "position" is one place on the ring: a beat in a meter, a count in a compás.

export const MUTE = 0;
export const NORMAL = 1;
export const ACCENT = 2;
export const STRONG = 3;
export const LEVEL_NAMES = ['muted', 'normal', 'accent', 'strong'];

/** Tapping a beat cycles normal → accent → strong → muted → normal. */
export function nextLevel(level) {
  return { 1: 2, 2: 3, 3: 0, 0: 1 }[level] ?? 1;
}

function meter(id, label, levels, extra = {}) {
  return {
    id,
    kind: 'meter',
    label,
    counts: levels.length,
    labels: levels.map((_, i) => String(i + 1)),
    order: levels.map((_, i) => i),
    levels,
    pulseScale: 1,
    ...extra,
  };
}

// For /8 meters each listed pulse is one click at the BPM (an eighth note), shown as "♪ = BPM".
export const METERS = [
  meter('plain', 'Plain click', [1, 1, 1, 1], { plain: true, note: 'No accents. Trainers count 4 clicks as a bar.' }),
  meter('2/4', '2/4', [3, 1]),
  meter('3/4', '3/4', [3, 1, 1]),
  meter('4/4', '4/4', [3, 1, 1, 1]),
  meter('5/4', '5/4', [3, 1, 1, 2, 1], { note: 'Grouped 3+2. Tap a beat to move the accent.' }),
  meter('6/8', '6/8', [3, 1, 1, 2, 1, 1], { eighths: true }),
  meter('7/8', '7/8', [3, 1, 2, 1, 2, 1, 1], { eighths: true, note: 'Grouped 2+2+3.' }),
  meter('12/8', '12/8', [3, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1, 1], { eighths: true }),
];

export const SEVEN_GROUPINGS = {
  '2+2+3': [3, 1, 2, 1, 2, 1, 1],
  '3+2+2': [3, 1, 1, 2, 1, 2, 1],
  '2+3+2': [3, 1, 2, 1, 1, 2, 1],
};

export function meterById(id) {
  return METERS.find((m) => m.id === id) || METERS[3];
}

// Offsets are fractions of one position. `main: false` means the beat itself is silent.
export const SUBDIVISIONS = [
  { id: 'quarter', label: 'Quarter', short: '♩', offsets: [0] },
  { id: 'eighth', label: 'Eighths', short: '♫', offsets: [0, 1 / 2] },
  { id: 'triplet', label: 'Triplets', short: '3', offsets: [0, 1 / 3, 2 / 3] },
  { id: 'sixteenth', label: 'Sixteenths', short: '16', offsets: [0, 1 / 4, 2 / 4, 3 / 4] },
  { id: 'dotted', label: 'Dotted eighth', short: '♪.', offsets: [0, 3 / 4] },
  { id: 'offbeat', label: 'Offbeat only', short: '&', offsets: [1 / 2], main: false, carryLevel: true },
  { id: 'backbeat', label: 'Backbeat', short: '2·4', offsets: [0], backbeat: true },
  { id: 'shuffle', label: 'Shuffle', short: 'sh', offsets: [0, 2 / 3] },
];

export function subdivisionById(id) {
  return SUBDIVISIONS.find((s) => s.id === id) || SUBDIVISIONS[0];
}

/**
 * The clicks for one position, as fractions of that position's length.
 * Returns [{ offset, level, kind }] where kind is 'beat' | 'sub' | 'ghost' (ghost = visual only).
 * `index` is the 0-based place in the bar, used by backbeat (accents on beats 2 and 4).
 */
export function clicksFor(level, subdivisionId, index = 0) {
  const sub = subdivisionById(subdivisionId);
  let lvl = level;
  if (sub.backbeat && lvl !== MUTE) lvl = index % 2 === 1 ? ACCENT : NORMAL;
  const out = [];
  if (sub.main === false) out.push({ offset: 0, level: lvl, kind: 'ghost' });
  for (const offset of sub.offsets) {
    if (offset === 0) out.push({ offset, level: lvl, kind: 'beat' });
    else out.push({ offset, level: lvl === MUTE ? MUTE : sub.carryLevel ? lvl : NORMAL, kind: 'sub' });
  }
  return out;
}
