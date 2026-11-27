import test from 'node:test';
import assert from 'node:assert/strict';
import { markingFor, clampBpm, createTapTempo, MARKINGS } from '../src/metronome/tempo.js';

test('markings cover every BPM with no gaps', () => {
  for (let b = 20; b <= 360; b += 1) assert.ok(markingFor(b), `no marking at ${b}`);
  for (let i = 1; i < MARKINGS.length; i += 1) assert.equal(MARKINGS[i].min, MARKINGS[i - 1].max + 1);
});

test('marking edges', () => {
  assert.equal(markingFor(24), 'Larghissimo');
  assert.equal(markingFor(25), 'Grave');
  assert.equal(markingFor(60), 'Adagio');
  assert.equal(markingFor(72), 'Adagietto');
  assert.equal(markingFor(76), 'Andante');
  assert.equal(markingFor(108), 'Moderato');
  assert.equal(markingFor(114), 'Allegretto');
  assert.equal(markingFor(120), 'Allegro');
  assert.equal(markingFor(156), 'Vivace');
  assert.equal(markingFor(168), 'Presto');
  assert.equal(markingFor(200), 'Prestissimo');
  assert.equal(markingFor(75.6), 'Andante');
});

test('clamp', () => {
  assert.equal(clampBpm(5), 20);
  assert.equal(clampBpm(999), 360);
  assert.equal(clampBpm('abc'), 120);
  assert.equal(clampBpm(99.6), 100);
});

test('tap tempo reads from the second tap and averages', () => {
  const t = createTapTempo();
  assert.equal(t.tap(0).bpm, null);
  assert.equal(t.tap(500).bpm, 120);
  assert.equal(t.tap(1000).bpm, 120);
  const r = t.tap(1520); // slightly late
  assert.ok(r.bpm >= 117 && r.bpm <= 120, String(r.bpm));
});

test('tap tempo starts over after a 2 s gap', () => {
  const t = createTapTempo();
  t.tap(0); t.tap(600);
  const r = t.tap(5000);
  assert.equal(r.bpm, null);
  assert.equal(r.taps, 1);
});

test('tap tempo ignores one doubled tap', () => {
  const t = createTapTempo();
  [0, 500, 1000, 1500, 1520].forEach((ms) => t.tap(ms));
  const r = t.tap(2000);
  // intervals 500, 500, 500, 20, 480: the 20 ms bounce is dropped
  assert.ok(r.bpm >= 119 && r.bpm <= 125, String(r.bpm));
});

test('tap tempo keeps only the last 4 intervals', () => {
  const t = createTapTempo();
  [0, 1000, 2000].forEach((ms) => t.tap(ms)); // 60 BPM
  let r;
  for (let ms = 2500; ms <= 4500; ms += 500) r = t.tap(ms); // then 120 BPM
  assert.equal(r.bpm, 120);
});
