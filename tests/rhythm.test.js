import test from 'node:test';
import assert from 'node:assert/strict';
import { METERS, meterById, clicksFor, nextLevel, SUBDIVISIONS } from '../src/metronome/rhythm.js';
import { PALOS, paloById } from '../src/metronome/palos.js';

const accentsOf = (p) => p.levels.map((l, i) => (l >= 2 ? i + 1 : null)).filter(Boolean);

test('every meter the brief asked for is there', () => {
  for (const id of ['plain', '2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8']) assert.equal(meterById(id).id, id);
  assert.equal(meterById('plain').levels.every((l) => l === 1), true);
  assert.equal(METERS.find((m) => m.id === '12/8').counts, 12);
});

test('subdivisions', () => {
  assert.deepEqual(clicksFor(1, 'quarter').map((c) => c.offset), [0]);
  assert.deepEqual(clicksFor(1, 'eighth').map((c) => c.offset), [0, 0.5]);
  assert.equal(clicksFor(1, 'triplet').length, 3);
  assert.equal(clicksFor(1, 'sixteenth').length, 4);
  assert.deepEqual(clicksFor(1, 'dotted').map((c) => c.offset), [0, 0.75]);
  assert.equal(SUBDIVISIONS.length >= 7, true);
});

test('offbeat: the beat is silent, the & keeps the accent', () => {
  const c = clicksFor(3, 'offbeat');
  assert.deepEqual(c.map((x) => x.kind), ['ghost', 'sub']);
  assert.equal(c[1].offset, 0.5);
  assert.equal(c[1].level, 3);
});

test('backbeat accents 2 and 4', () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => clicksFor(3, 'backbeat', i)[0].level), [1, 2, 1, 2]);
});

test('a muted beat mutes its subdivisions too', () => {
  assert.ok(clicksFor(0, 'sixteenth').every((c) => c.level === 0));
});

test('tap cycle: normal, accent, strong, muted, normal', () => {
  assert.deepEqual([1, 2, 3, 0].map(nextLevel), [2, 3, 0, 1]);
});

test('palo accents match Lorn\'s list', () => {
  assert.deepEqual(accentsOf(paloById('solea')), [3, 6, 8, 10, 12]);
  assert.deepEqual(accentsOf(paloById('bulerias')), [3, 6, 8, 10, 12]);
  assert.deepEqual(accentsOf(paloById('alegrias')), [3, 6, 8, 10, 12]);
  assert.deepEqual(accentsOf(paloById('seguiriya')), [1, 3, 5, 8, 11]);
  assert.equal(paloById('fandangos-huelva').counts, 12);
  assert.equal(paloById('tangos').counts, 8);
});

test('bulerías and alegrías are counted from 12', () => {
  assert.deepEqual(paloById('bulerias').order.map((i) => i + 1), [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(paloById('alegrias').order[0], 11);
  assert.equal(paloById('solea').order[0], 0);
});

test('every palo has levels, labels and order of the same length', () => {
  for (const p of PALOS) {
    assert.equal(p.levels.length, p.counts, p.id);
    assert.equal(p.labels.length, p.counts, p.id);
    assert.equal(p.order.length, p.counts, p.id);
    assert.equal(new Set(p.order).size, p.counts, p.id);
  }
});
