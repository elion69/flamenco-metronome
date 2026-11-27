// engine.js: the pure sequencer. It walks the ring one position at a time and says exactly
// when (on the audio clock) each click falls. No DOM, no audio, no timers: the scheduler
// asks it for the next position until it has filled the lookahead window.
//
// Times are added up from the start time, never read back from a wall clock, so the
// click cannot drift. A tempo change takes effect at the next position.
import { clicksFor, MUTE, NORMAL, ACCENT } from './rhythm.js';

/**
 * plan() is read at every position, so live edits (nudges, accents, subdivision) apply at once.
 * It returns {
 *   pattern: { counts, order, levels, labels, pulseScale },
 *   subdivision: id,
 *   bpmAt(bar, barStartSec): number   // base BPM or the speed trainer's BPM for that bar
 *   silentBar(bar): boolean           // gap trainer
 *   dropChance: 0..1                  // random dropped beats
 *   countIn: number of positions to count in (0 = none)
 * }
 */
export function createSequencer(plan, { random = Math.random } = {}) {
  let time = 0;
  let bar = 0;
  let index = 0;
  let countInLeft = 0;
  let countInTotal = 0;
  let elapsed = 0; // seconds of real playing (count-in excluded)
  let barStart = 0;
  let barSilent = false;

  function reset(startTime) {
    const p = plan();
    time = startTime;
    bar = 0;
    index = 0;
    elapsed = 0;
    barStart = 0;
    countInTotal = Math.max(0, Math.round(p.countIn || 0));
    countInLeft = countInTotal;
    barSilent = false;
  }

  /** Move the next position to `t` (used when tap tempo realigns while running). */
  function realign(t) {
    time = t;
  }

  function next() {
    const p = plan();
    const pat = p.pattern;
    const scale = pat.pulseScale || 1;

    if (countInLeft > 0) {
      const bpm = p.bpmAt(0, 0);
      const dur = 60 / bpm / scale;
      const n = countInTotal - countInLeft;
      const ev = {
        time, duration: dur, bar: -1, index: n, pos: null, label: String(n + 1),
        level: n === 0 ? ACCENT : NORMAL, silent: false, countIn: true, bpm,
        clicks: [{ time, level: n === 0 ? ACCENT : NORMAL, kind: 'count' }],
      };
      time += dur;
      countInLeft -= 1;
      return ev;
    }

    if (index >= pat.order.length) { index = 0; bar += 1; }
    if (index === 0) {
      barStart = elapsed;
      barSilent = Boolean(p.silentBar && p.silentBar(bar));
    }
    const pos = pat.order[index];
    const bpm = p.bpmAt(bar, barStart);
    const dur = 60 / bpm / scale;
    const level = pat.levels[pos] ?? NORMAL;
    const dropped = !barSilent && level !== MUTE && p.dropChance > 0 && random() < p.dropChance;
    const silent = barSilent || dropped;
    const clicks = clicksFor(level, p.subdivision, index).map((c) => ({
      time: time + c.offset * dur,
      level: silent ? MUTE : c.level,
      kind: c.kind,
    }));
    const ev = {
      time, duration: dur, bar, index, pos, label: pat.labels[pos], level,
      silent, dropped, countIn: false, bpm, clicks,
    };
    time += dur;
    elapsed += dur;
    index += 1;
    return ev;
  }

  /** The whole position state, so the scheduler can rewind and replay with new settings. */
  function snapshot() {
    return { time, bar, index, countInLeft, countInTotal, elapsed, barStart, barSilent };
  }
  function restore(snap) {
    ({ time, bar, index, countInLeft, countInTotal, elapsed, barStart, barSilent } = snap);
  }

  return {
    reset,
    next,
    realign,
    snapshot,
    restore,
    nextTime: () => time,
    elapsed: () => elapsed,
    bar: () => bar,
  };
}
