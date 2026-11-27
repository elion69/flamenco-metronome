// trainers.js: speed trainer and gap (mute-bar) trainer. Pure.

/**
 * Speed trainer: BPM for a bar.
 * cfg = { on, start, target, step, every, unit: 'bars' | 'minutes', atTarget: 'hold' | 'restart' }
 * Steps happen at bar lines. With unit 'minutes' the step lands on the first bar that starts
 * after each N minutes. It ramps down too, when the target is below the start.
 */
export function speedBpm(cfg, bar, barStartSec, baseBpm) {
  if (!cfg || !cfg.on) return baseBpm;
  const start = Number(cfg.start) || baseBpm;
  const target = Number(cfg.target) || start;
  const step = Math.abs(Number(cfg.step) || 0);
  const every = Math.max(1, Number(cfg.every) || 1);
  if (!step || start === target) return start;
  const raw = cfg.unit === 'minutes' ? Math.floor(barStartSec / (every * 60)) : Math.floor(bar / every);
  const dir = target > start ? 1 : -1;
  const stepsToTarget = Math.ceil(Math.abs(target - start) / step);
  const k = cfg.atTarget === 'restart' ? raw % (stepsToTarget + 1) : Math.min(raw, stepsToTarget);
  const bpm = start + dir * step * k;
  return dir > 0 ? Math.min(bpm, target) : Math.max(bpm, target);
}

/** Gap trainer: play `play` bars, then `mute` bars silent, repeating. cfg = { on, play, mute } */
export function gapSilent(cfg, bar) {
  if (!cfg || !cfg.on) return false;
  const play = Math.max(1, Number(cfg.play) || 1);
  const mute = Math.max(0, Number(cfg.mute) || 0);
  if (!mute || bar < 0) return false;
  return bar % (play + mute) >= play;
}

/** A one-line description for the trainer chip. */
export function describeSpeed(cfg) {
  if (!cfg || !cfg.on) return 'Off';
  const sign = Number(cfg.target) >= Number(cfg.start) ? '+' : '−';
  return `${cfg.start}→${cfg.target}, ${sign}${cfg.step} every ${cfg.every} ${cfg.unit === 'minutes' ? 'min' : 'bars'}`;
}

export function describeGap(cfg) {
  if (!cfg || !cfg.on) return 'Off';
  return `${cfg.play} on, ${cfg.mute} off`;
}
