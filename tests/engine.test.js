import test from 'node:test';
import assert from 'node:assert/strict';
import { createSequencer } from '../src/metronome/engine.js';
import { meterById } from '../src/metronome/rhythm.js';
import { paloById } from '../src/metronome/palos.js';
import { speedBpm, gapSilent } from '../src/metronome/trainers.js';

function planOf(over = {}) {
  const st = { pattern: meterById('4/4'), subdivision: 'quarter', bpm: 120, countIn: 0, dropChance: 0, speed: null, gap: null, ...over };
  const plan = () => ({
    pattern: st.pattern,
    subdivision: st.subdivision,
    bpmAt: (bar, sec) => speedBpm(st.speed, bar, sec, st.bpm),
    silentBar: (bar) => gapSilent(st.gap, bar),
    dropChance: st.dropChance,
    countIn: st.countIn,
  });
  return { st, plan };
}

const close = (a, b) => Math.abs(a - b) < 1e-9;

test('120 BPM in 4/4: a click every 0.5 s, bar of 4, accent on 1', () => {
  const { plan } = planOf();
  const seq = createSequencer(plan);
  seq.reset(10);
  const evs = Array.from({ length: 9 }, () => seq.next());
  evs.forEach((e, i) => assert.ok(close(e.time, 10 + i * 0.5), `beat ${i} at ${e.time}`));
  assert.deepEqual(evs.slice(0, 5).map((e) => e.level), [3, 1, 1, 1, 3]);
  assert.deepEqual(evs.map((e) => e.bar), [0, 0, 0, 0, 1, 1, 1, 1, 2]);
});

test('no drift over an hour at 180 BPM', () => {
  const { plan } = planOf({ bpm: 180 });
  const seq = createSequencer(plan);
  seq.reset(0);
  let last;
  for (let i = 0; i < 180 * 60; i += 1) last = seq.next();
  assert.ok(Math.abs(last.time - (180 * 60 - 1) / 3) < 1e-6);
});

test('a tempo change lands on the next beat without a jump', () => {
  const { st, plan } = planOf();
  const seq = createSequencer(plan);
  seq.reset(0);
  seq.next(); seq.next(); // 0, 0.5
  st.bpm = 60;
  const e = seq.next();
  assert.ok(close(e.time, 1.0));
  assert.ok(close(seq.next().time, 2.0));
});

test('subdivision times sit inside the beat', () => {
  const { plan } = planOf({ subdivision: 'triplet' });
  const seq = createSequencer(plan);
  seq.reset(0);
  const e = seq.next();
  assert.deepEqual(e.clicks.map((c) => Number(c.time.toFixed(6))), [0, Number((0.5 / 3).toFixed(6)), Number((1 / 3).toFixed(6))]);
});

test('bulerías starts on 12 and its accents fall on 12, 3, 6, 8, 10', () => {
  const { plan } = planOf({ pattern: paloById('bulerias'), bpm: 240 });
  const seq = createSequencer(plan);
  seq.reset(0);
  const evs = Array.from({ length: 12 }, () => seq.next());
  assert.equal(evs[0].label, '12');
  assert.deepEqual(evs.filter((e) => e.level >= 2).map((e) => e.label), ['12', '3', '6', '8', '10']);
});

test('rumba: eighth positions run twice as fast as the BPM', () => {
  const { plan } = planOf({ pattern: paloById('rumba'), bpm: 120 });
  const seq = createSequencer(plan);
  seq.reset(0);
  const a = seq.next();
  const b = seq.next();
  assert.ok(close(b.time - a.time, 0.25));
});

test('count-in plays first and is not bar 0', () => {
  const { plan } = planOf({ countIn: 4 });
  const seq = createSequencer(plan);
  seq.reset(0);
  const evs = Array.from({ length: 5 }, () => seq.next());
  assert.deepEqual(evs.map((e) => e.countIn), [true, true, true, true, false]);
  assert.equal(evs[4].bar, 0);
  assert.ok(close(evs[4].time, 2));
});

test('gap trainer: 2 bars on, 1 bar silent', () => {
  const { plan } = planOf({ gap: { on: true, play: 2, mute: 1 } });
  const seq = createSequencer(plan);
  seq.reset(0);
  const evs = Array.from({ length: 16 }, () => seq.next());
  const silentBars = [...new Set(evs.filter((e) => e.silent).map((e) => e.bar))];
  assert.deepEqual(silentBars, [2]);
  assert.ok(evs.filter((e) => e.bar === 2).every((e) => e.clicks.every((c) => c.level === 0)));
});

test('speed trainer steps at the bar line', () => {
  const { plan } = planOf({ speed: { on: true, start: 100, target: 108, step: 4, every: 1, unit: 'bars' } });
  const seq = createSequencer(plan);
  seq.reset(0);
  const evs = Array.from({ length: 16 }, () => seq.next());
  assert.deepEqual([0, 4, 8, 12].map((i) => evs[i].bpm), [100, 104, 108, 108]);
});

test('random drop silences some beats but never the timing', () => {
  let n = 0;
  const { plan } = planOf({ dropChance: 0.5 });
  const seq = createSequencer(plan, { random: () => ((n += 1) % 2 ? 0.1 : 0.9) });
  seq.reset(0);
  const evs = Array.from({ length: 8 }, () => seq.next());
  assert.deepEqual(evs.map((e) => e.dropped), [true, false, true, false, true, false, true, false]);
  evs.forEach((e, i) => assert.ok(close(e.time, i * 0.5)));
});
