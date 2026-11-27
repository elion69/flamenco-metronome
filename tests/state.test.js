import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, merge, effectivePattern, levelsKey, presetFrom, applyPreset, upsertPreset, starterPresets, countInLength } from '../src/metronome/state.js';

test('merge keeps new defaults and clamps BPM', () => {
  const s = merge({ bpm: 9999, timer: { minutes: 15 } });
  assert.equal(s.bpm, 360);
  assert.equal(s.timer.minutes, 15);
  assert.equal(s.timer.chime, true);
  assert.equal(s.sounds.compas.kit, 'flamenco');
});

test('edited accents override the preset, per meter or palo', () => {
  const s = defaults();
  s.levels[levelsKey(s)] = [3, 0, 2, 1];
  assert.deepEqual(effectivePattern(s).levels, [3, 0, 2, 1]);
  const c = { ...s, mode: 'compas', palo: 'solea' };
  assert.equal(effectivePattern(c).levels[11], 3);
});

test('7/8 grouping', () => {
  const s = { ...defaults(), meter: '7/8', sevenGrouping: '3+2+2' };
  assert.deepEqual(effectivePattern(s).levels, [3, 1, 1, 2, 1, 2, 1]);
});

test('preset round trip', () => {
  const s = { ...defaults(), mode: 'compas', palo: 'bulerias', bpm: 230, subdivision: 'eighth' };
  s.levels['palo:bulerias'] = [1, 1, 2, 1, 1, 2, 1, 2, 1, 2, 1, 3];
  const p = presetFrom(s, '  Bulerías fast  ');
  assert.equal(p.name, 'Bulerías fast');
  const back = applyPreset(defaults(), p);
  assert.equal(back.mode, 'compas');
  assert.equal(back.palo, 'bulerias');
  assert.equal(back.bpm, 230);
  assert.equal(back.preset, 'Bulerías fast');
  assert.deepEqual(back.levels['palo:bulerias'], s.levels['palo:bulerias']);
});

test('upsert replaces by name, case-insensitive', () => {
  let list = upsertPreset([], { name: 'Soleá' });
  list = upsertPreset(list, { name: 'soleá', bpm: 1 });
  assert.equal(list.length, 1);
  assert.equal(list[0].bpm, 1);
  assert.ok(starterPresets().length >= 5);
});

test('count-in length', () => {
  const s = { ...defaults(), countIn: true };
  assert.equal(countInLength(s, effectivePattern(s)), 4);
  const c = { ...s, mode: 'compas', palo: 'solea' };
  assert.equal(countInLength(c, effectivePattern(c)), 4);
  assert.equal(countInLength({ ...s, countIn: false }, effectivePattern(s)), 0);
});
