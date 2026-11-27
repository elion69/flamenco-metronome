// palos.js: flamenco compás presets for the 12-count ring. Pure.
//
// Positions are counts 1..12 (index 0 = count 1). The ring always shows 12 at the top,
// like the "reloj flamenco". `start` is the count the cycle begins on.
// Accent patterns checked 11/27/26; see the build summary for sources and the one flag
// (Fandangos de Huelva, where sources disagree).

const N = 1, A = 2, S = 3;

function twelve(accents, strong = []) {
  const levels = Array(12).fill(N);
  for (const c of accents) levels[c - 1] = A;
  for (const c of strong) levels[c - 1] = S;
  return levels;
}

function orderFrom(start, counts) {
  return Array.from({ length: counts }, (_, i) => (start - 1 + i) % counts);
}

function palo(def) {
  const counts = def.levels.length;
  return {
    kind: 'compas',
    pulseScale: 1,
    start: 1,
    labels: Array.from({ length: counts }, (_, i) => String(i + 1)),
    ...def,
    counts,
    order: orderFrom(def.start || 1, counts),
  };
}

export const PALOS = [
  palo({
    id: 'solea', label: 'Soleá', bpm: 120,
    levels: twelve([3, 6, 8, 10], [12]),
    note: 'Accents 3, 6, 8, 10, 12. Counted from 1.',
  }),
  palo({
    id: 'bulerias', label: 'Bulerías', bpm: 220, start: 12,
    levels: twelve([3, 6, 8, 10], [12]),
    note: 'Counted 12, 1, 2 … 11. Accents 12, 3, 6, 8, 10.',
  }),
  palo({
    id: 'alegrias', label: 'Alegrías', bpm: 160, start: 12,
    levels: twelve([3, 6, 8, 10], [12]),
    note: 'Soleá accents 3, 6, 8, 10, 12, counted from 12.',
  }),
  palo({
    id: 'seguiriya', label: 'Seguiriya', bpm: 150,
    levels: twelve([3, 5, 8, 11], [1]),
    beatLabels: { 1: '1', 3: '2', 5: '3', 8: '4', 11: '5' },
    note: '12 counts felt as 5 beats: 1, 3, 5, 8, 11 (short, short, long, long, short).',
  }),
  palo({
    id: 'fandangos-huelva', label: 'Fandangos de Huelva', bpm: 180,
    levels: twelve([4, 7, 10], [1]),
    note: 'In 3: beat 1 of each group of 3 (1, 4, 7, 10). Sources differ; see the alternate.',
  }),
  palo({
    id: 'fandangos-alt', label: 'Fandangos (3 & 5 feel)', bpm: 180,
    levels: twelve([3, 5, 9, 11]),
    note: 'The 6-count feel some teachers use, accents on 3 and 5, twice round.',
  }),
  palo({
    id: 'tangos', label: 'Tangos', bpm: 120,
    levels: [N, A, A, A, N, A, A, A],
    note: '8 counts (two of 4). Beat 1 is soft; 2, 3, 4 carry the palmas.',
  }),
  palo({
    id: 'tientos', label: 'Tientos', bpm: 70,
    levels: [N, A, A, A, N, A, A, A],
    note: 'Slow tangos. Try Shuffle or Triplets for the swing.',
  }),
  palo({
    id: 'rumba', label: 'Rumba', bpm: 100, pulseScale: 2,
    levels: [S, N, N, A, N, N, A, N],
    labels: ['1', '&', '2', '&', '3', '&', '4', '&'],
    note: 'Eighths in 3+3+2 over 4/4. BPM is the quarter note.',
  }),
  palo({
    id: 'guajiras', label: 'Guajiras', bpm: 150, start: 12,
    levels: twelve([3, 6, 8, 10], [12]),
    note: 'Counted from 12, accents 12, 3, 6, 8, 10.',
  }),
];

export function paloById(id) {
  return PALOS.find((p) => p.id === id) || PALOS[0];
}
