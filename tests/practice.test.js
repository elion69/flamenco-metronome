import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../src/metronome/practice-timer.js';
import { createPracticeLog, minutesOn, bestBpm, toCsv, toText } from '../src/metronome/practice-log.js';

function memStore() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('countdown runs, pauses, finishes once', () => {
  let t = T.newTimer('down', 5);
  t = T.start(t, 0);
  assert.equal(T.formatClock(T.read(t, 1000).ms, { roundUp: true }), '4:59');
  t = T.pause(t, 60_000);
  assert.equal(T.read(t, 999_999).ms, 240_000);
  t = T.start(t, 100_000);
  const r = T.read(t, 400_000);
  assert.equal(r.ms, 0);
  assert.equal(r.finished, true);
  t = T.markFired(t, 400_000);
  assert.equal(T.read(t, 500_000).finished, false);
  assert.equal(T.isRunning(t), false);
});

test('stopwatch counts up', () => {
  let t = T.newTimer('up');
  t = T.start(t, 1000);
  assert.equal(T.formatClock(T.read(t, 3_726_000).ms), '1:02:05');
});

test('restarting a finished countdown starts a fresh block', () => {
  let t = T.markFired(T.start(T.newTimer('down', 1), 0), 60_000);
  t = T.start(t, 70_000);
  assert.equal(T.read(t, 70_000).ms, 60_000);
});

test('a session over 60 s is logged once, with the BPM range', () => {
  let now = Date.parse('2026-11-27T19:00:00-06:00');
  const sent = [];
  const log = createPracticeLog({ store: memStore(), emit: (e) => sent.push(e), now: () => now, tz: 'America/Chicago' });
  log.start({ bpm: 90, mode: 'compas', palo: 'solea', meter: '4/4', subdivision: 'quarter', preset: 'Soleá drill' });
  now += 5 * 60_000;
  log.update({ bpm: 110, mode: 'compas', palo: 'solea', meter: '4/4', subdivision: 'quarter', preset: 'Soleá drill' });
  now += 5 * 60_000;
  log.stop({ bpm: 110, mode: 'compas', palo: 'solea', meter: '4/4', subdivision: 'quarter', preset: 'Soleá drill' });
  now += 2 * 60_000;
  assert.equal(log.tick(), null); // still inside the 5 minute gap
  log.start({ bpm: 100, mode: 'compas', palo: 'solea', meter: '4/4', subdivision: 'quarter', preset: 'Soleá drill' });
  now += 10 * 60_000;
  log.stop({ bpm: 100, mode: 'compas', palo: 'solea', meter: '4/4', subdivision: 'quarter', preset: 'Soleá drill' });
  now += 6 * 60_000;
  const ev = log.tick();
  assert.equal(sent.length, 1);
  assert.equal(ev.app, 'metronome');
  assert.equal(ev.type, 'session');
  assert.equal(ev.active_s, 20 * 60);
  assert.equal(ev.paused_s, 2 * 60);
  assert.equal(ev.bpm_min, 90);
  assert.equal(ev.bpm_max, 110);
  assert.equal(ev.bpm_start, 90);
  assert.equal(ev.bpm_end, 100);
  assert.equal(ev.palo, 'solea');
  assert.equal(ev.preset, 'Soleá drill');
  assert.equal(ev.day, '2026-11-27');
  assert.equal(ev.started_at, '2026-11-27T19:00:00.000-06:00');
  assert.equal(ev.ended_at, '2026-11-27T19:22:00.000-06:00');
  assert.equal(log.history().length, 1);
  assert.equal(bestBpm(log.history(), 'Soleá drill'), 110);
  assert.equal(minutesOn(log.history(), '2026-11-27'), 20);
});

test('under 60 s is not logged', () => {
  let now = 0;
  const sent = [];
  const log = createPracticeLog({ store: memStore(), emit: (e) => sent.push(e), now: () => now });
  log.start({ bpm: 100, mode: 'meter', meter: '4/4' });
  now += 45_000;
  log.stop({ bpm: 100, mode: 'meter', meter: '4/4' });
  now += 10 * 60_000;
  assert.equal(log.tick(), null);
  assert.equal(sent.length, 0);
  assert.equal(log.openSession(), null);
});

test('an app closed mid-play still logs, ending at the last time it was seen', () => {
  const store = memStore();
  let now = 1_000_000;
  const first = createPracticeLog({ store, now: () => now });
  first.start({ bpm: 120, mode: 'meter', meter: '3/4' });
  now += 30_000;
  first.update({ bpm: 120, mode: 'meter', meter: '3/4', force: true });
  now += 90_000;
  first.update({ bpm: 126, mode: 'meter', meter: '3/4', force: true });
  // app killed here; relaunch an hour later
  now += 3_600_000;
  const sent = [];
  const second = createPracticeLog({ store, emit: (e) => sent.push(e), now: () => now });
  const ev = second.tick();
  assert.equal(sent.length, 1);
  assert.equal(ev.active_s, 120);
  assert.equal(ev.bpm_max, 126);
});

test('bar updates save the open session every 15 s, so a killed app loses little', () => {
  const store = memStore();
  let now = 5_000_000;
  const first = createPracticeLog({ store, now: () => now });
  first.start({ bpm: 100, mode: 'meter', meter: '4/4' });
  for (let i = 0; i < 60; i += 1) { now += 2000; first.update({ bpm: 100 + i, mode: 'meter', meter: '4/4' }); }
  // killed after 120 s of play; the last save was at most 15 s before
  now += 3_600_000;
  const ev = createPracticeLog({ store, now: () => now }).tick();
  assert.ok(ev.active_s >= 105 && ev.active_s <= 120, String(ev.active_s));
});

test('relaunch inside 5 minutes: the cut-off session continues as one', () => {
  const store = memStore();
  let now = 9_000_000;
  const first = createPracticeLog({ store, now: () => now });
  first.start({ bpm: 90, mode: 'meter', meter: '4/4' });
  now += 60_000;
  first.update({ bpm: 90, mode: 'meter', meter: '4/4', force: true });
  now += 60_000; // app killed here, about a minute after the last save
  const second = createPracticeLog({ store, now: () => now });
  assert.equal(second.tick(), null);
  second.start({ bpm: 95, mode: 'meter', meter: '4/4' });
  now += 120_000;
  const ev = second.endNow({ bpm: 95, mode: 'meter', meter: '4/4' });
  assert.equal(ev.active_s, 180); // 60 s counted before the cut, 120 s after
  assert.equal(ev.bpm_max, 95);
});

test('End session closes at once', () => {
  let now = 0;
  const log = createPracticeLog({ store: memStore(), now: () => now });
  log.start({ bpm: 100, mode: 'meter', meter: '4/4' });
  now += 3 * 60_000;
  const ev = log.endNow({ bpm: 100, mode: 'meter', meter: '4/4' });
  assert.equal(ev.active_s, 180);
});

test('exports', () => {
  const h = [{ day: '2026-11-27', started_at: '2026-11-27T19:00:00.000-06:00', ended_at: '2026-11-27T19:20:00.000-06:00', active_s: 1200, mode: 'compas', palo: 'solea', bpm_min: 90, bpm_max: 110, preset: 'a, b', id: 'x' }];
  const csv = toCsv(h).split('\n');
  assert.equal(csv.length, 2);
  assert.ok(csv[1].includes('"a, b"'));
  assert.equal(toText(h, { names: { solea: 'Soleá' } }), '- 2026-11-27 19:00-19:20: Soleá, 90-110 BPM, 20 min (a, b)');
});

test('countdown repeat starts the next block from zero, counts rounds, carries overshoot', async () => {
  const T = await import('../src/metronome/practice-timer.js');
  let t = T.start(T.newTimer('down', 1), 0);
  assert.equal(T.read(t, 60_000).finished, true);
  t = T.repeat(t, 60_250); // checked 250 ms late
  assert.equal(t.rounds, 1);
  assert.equal(T.read(t, 60_250).finished, false);
  assert.equal(T.read(t, 60_250).ms, 59_750); // the late 250 ms counts toward block 2
  assert.equal(T.read(t, 120_000).finished, true);
  t = T.repeat(t, 120_000);
  assert.equal(t.rounds, 2);
  assert.equal(T.reset(t).rounds, 0);
});

test('overtime: past zero the clock counts up, pause and resume keep the overtime', async () => {
  const T = await import('../src/metronome/practice-timer.js');
  let t = T.start(T.newTimer('down', 1), 0);
  assert.equal(T.read(t, 60_000).finished, true);
  t = T.startOver(t);
  let r = T.read(t, 90_000);
  assert.equal(r.over, true);
  assert.equal(r.finished, false);
  assert.equal(r.done, false);
  assert.equal(r.ms, 30_000);
  t = T.pause(t, 90_000);
  t = T.start(t, 200_000); // resuming must not reset the block
  assert.equal(T.read(t, 210_000).ms, 40_000);
  assert.equal(T.reset(t).over, false);
});
