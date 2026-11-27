import test from 'node:test';
import assert from 'node:assert/strict';
import { speedBpm, gapSilent, describeSpeed } from '../src/metronome/trainers.js';

const cfg = { on: true, start: 80, target: 100, step: 5, every: 2, unit: 'bars', atTarget: 'hold' };

test('ramp up every 2 bars and hold at the target', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 6, 8, 20].map((b) => speedBpm(cfg, b, 0, 80)), [80, 80, 85, 85, 90, 95, 100, 100]);
});

test('restart at the target', () => {
  const c = { ...cfg, atTarget: 'restart' };
  assert.deepEqual([8, 10, 12].map((b) => speedBpm(c, b, 0, 80)), [100, 80, 85]);
});

test('ramp down', () => {
  const c = { ...cfg, start: 120, target: 110, step: 4 };
  assert.deepEqual([0, 2, 4, 6].map((b) => speedBpm(c, b, 0, 120)), [120, 116, 112, 110]);
});

test('by minutes', () => {
  const c = { ...cfg, unit: 'minutes', every: 1 };
  assert.equal(speedBpm(c, 99, 59, 80), 80);
  assert.equal(speedBpm(c, 99, 61, 80), 85);
});

test('off uses the base BPM', () => {
  assert.equal(speedBpm({ ...cfg, on: false }, 50, 0, 133), 133);
  assert.equal(describeSpeed({ on: false }), 'Off');
});

test('gap trainer pattern', () => {
  const g = { on: true, play: 3, mute: 1 };
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((b) => gapSilent(g, b)), [false, false, false, true, false, false, false, true]);
  assert.equal(gapSilent({ on: true, play: 2, mute: 0 }, 1), false);
  assert.equal(gapSilent(g, -1), false);
});
