// sounds.js: Web Audio synthesis for every click voice. Nothing is downloaded, so it works offline.
// Each voice schedules its nodes at an exact audio-clock time and returns them, so the scheduler
// can cancel clicks that are queued but not yet heard.
//
// The output chain and the keep-alive noise bed are the Interval Timer's (src/timer/sounds.js).

const LEVEL_GAIN = { 0: 0, 1: 0.58, 2: 0.82, 3: 1 };
const SUB_GAIN = 0.5;

const noiseCache = new WeakMap();
export function noiseBuffer(ctx) {
  if (noiseCache.has(ctx)) return noiseCache.get(ctx);
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
  noiseCache.set(ctx, buf);
  return buf;
}

export function createOutput(ctx, volume = 0.8) {
  const master = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 6;
  comp.ratio.value = 6;
  comp.attack.value = 0.002;
  comp.release.value = 0.2;
  const makeup = ctx.createGain();
  makeup.gain.value = 1.2;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.1;
  const trim = ctx.createGain();
  trim.gain.value = 0.92;
  master.connect(comp);
  comp.connect(makeup);
  makeup.connect(limiter);
  limiter.connect(trim);
  trim.connect(ctx.destination);
  function setVolume(value) {
    const v = Math.min(1, Math.max(0, Number(value)));
    master.gain.setTargetAtTime(v * v * 1.6, ctx.currentTime, 0.01);
  }
  setVolume(volume);
  return { input: master, setVolume };
}

/** A near-silent noise bed so Android keeps the audio running with the screen off. */
export function createKeepAlive(ctx) {
  let src = null;
  let gain = null;
  return {
    start() {
      if (src) return;
      gain = ctx.createGain();
      gain.gain.value = 0.0002; // about -74 dB of low rumble: keeps Android's audio awake, never heard
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 150;
      src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      src.loop = true;
      src.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);
      src.start();
    },
    stop() {
      try { src?.stop(); } catch { /* already stopped */ }
      src?.disconnect();
      gain?.disconnect();
      src = null;
      gain = null;
    },
    get running() { return !!src; },
  };
}

// ---- building blocks ---------------------------------------------------------

function env(ctx, out, t, peak, decay, attack = 0.001) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  g.connect(out);
  return g;
}

function osc(ctx, out, t, { type = 'sine', freq, to, glide = 0.05, peak, decay, attack }) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + glide);
  o.connect(env(ctx, out, t, peak, decay, attack));
  o.start(t);
  o.stop(t + (attack || 0.001) + decay + 0.02);
  return o;
}

function noise(ctx, out, t, { filters = [], peak, decay, attack }) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  let node = src;
  for (const f of filters) {
    const bq = ctx.createBiquadFilter();
    bq.type = f.type;
    bq.frequency.value = f.freq;
    if (f.q != null) bq.Q.value = f.q;
    node.connect(bq);
    node = bq;
  }
  node.connect(env(ctx, out, t, peak, decay, attack));
  const offset = Math.random() * 1.5;
  src.start(t, offset);
  src.stop(t + (attack || 0.001) + decay + 0.02);
  return src;
}

const pick = (level, kind, table) => (kind === 'sub' ? table.sub : table[level] ?? table[1]);

// ---- voices ----------------------------------------------------------------
// Each: (ctx, out, t, level, kind, g) => [source nodes]

const voices = {
  click(ctx, out, t, level, kind, g) {
    const f = pick(level, kind, { 3: 1900, 2: 1500, 1: 1100, sub: 850 });
    return [osc(ctx, out, t, { type: 'square', freq: f, peak: 0.32 * g, decay: 0.028 })];
  },
  woodblock(ctx, out, t, level, kind, g) {
    const f = pick(level, kind, { 3: 1250, 2: 1060, 1: 880, sub: 720 });
    return [
      osc(ctx, out, t, { freq: f * 1.04, to: f, glide: 0.02, peak: 0.9 * g, decay: 0.07 }),
      osc(ctx, out, t, { type: 'triangle', freq: f * 2.62, peak: 0.18 * g, decay: 0.03 }),
      noise(ctx, out, t, { filters: [{ type: 'bandpass', freq: f * 2, q: 2 }], peak: 0.35 * g, decay: 0.012 }),
    ];
  },
  rimshot(ctx, out, t, level, kind, g) {
    const f = pick(level, kind, { 3: 520, 2: 470, 1: 430, sub: 400 });
    return [
      osc(ctx, out, t, { type: 'triangle', freq: f, peak: 0.7 * g, decay: 0.05 }),
      osc(ctx, out, t, { type: 'square', freq: 1780, peak: 0.12 * g, decay: 0.02 }),
      noise(ctx, out, t, { filters: [{ type: 'highpass', freq: 1800 }, { type: 'bandpass', freq: 3200, q: 0.9 }], peak: 0.8 * g, decay: 0.035 }),
    ];
  },
  beep(ctx, out, t, level, kind, g) {
    const f = kind === 'count' ? 880 : pick(level, kind, { 3: 1568, 2: 1319, 1: 988, sub: 784 });
    return [osc(ctx, out, t, { freq: f, peak: 0.6 * g, decay: 0.07, attack: 0.004 })];
  },
  claras(ctx, out, t, level, kind, g) {
    // Bright palmas: a few hands hitting a hair apart, then the room tail.
    const nodes = [];
    const bp = [{ type: 'highpass', freq: 700 }, { type: 'bandpass', freq: 1700, q: 1.1 }];
    for (const dt of [0, 0.008, 0.017]) nodes.push(noise(ctx, out, t + dt, { filters: bp, peak: 0.9 * g, decay: 0.009 }));
    nodes.push(noise(ctx, out, t + 0.024, { filters: bp, peak: 0.75 * g, decay: 0.085 }));
    return nodes;
  },
  sordas(ctx, out, t, level, kind, g) {
    // Muted palmas: cupped hands, dull and short.
    const nodes = [];
    const lp = [{ type: 'lowpass', freq: 950 }, { type: 'bandpass', freq: 520, q: 0.8 }];
    for (const dt of [0, 0.007]) nodes.push(noise(ctx, out, t + dt, { filters: lp, peak: 1.1 * g, decay: 0.012 }));
    nodes.push(noise(ctx, out, t + 0.014, { filters: lp, peak: 0.9 * g, decay: 0.045 }));
    nodes.push(osc(ctx, out, t, { freq: 190, to: 140, glide: 0.04, peak: 0.25 * g, decay: 0.05 }));
    return nodes;
  },
  'cajon-bass'(ctx, out, t, level, kind, g) {
    return [
      osc(ctx, out, t, { freq: 125, to: 52, glide: 0.12, peak: 1.25 * g, decay: 0.26, attack: 0.002 }),
      noise(ctx, out, t, { filters: [{ type: 'lowpass', freq: 380 }], peak: 0.5 * g, decay: 0.04 }),
    ];
  },
  'cajon-slap'(ctx, out, t, level, kind, g) {
    const body = pick(level, kind, { 3: 360, 2: 330, 1: 300, sub: 280 });
    return [
      noise(ctx, out, t, { filters: [{ type: 'bandpass', freq: 2300, q: 0.8 }], peak: 0.85 * g, decay: 0.05 }),
      osc(ctx, out, t, { type: 'triangle', freq: body, to: body * 0.8, glide: 0.05, peak: 0.45 * g, decay: 0.06 }),
      noise(ctx, out, t + 0.004, { filters: [{ type: 'highpass', freq: 4200 }], peak: 0.22 * g, decay: 0.13 }), // the snare wires
    ];
  },
  'claras+bass'(ctx, out, t, level, kind, g) {
    return [...voices.claras(ctx, out, t, level, kind, g), ...voices['cajon-bass'](ctx, out, t, level, kind, g * 0.9)];
  },
  none() { return []; },
};

export const VOICE_IDS = Object.keys(voices);

/** Play one click. Returns its source nodes (to cancel) and when it is finished. */
export function playClick(ctx, out, { time, level, kind, voice }) {
  if (!level || kind === 'ghost') return [];
  const base = LEVEL_GAIN[level] ?? 0.58;
  const g = kind === 'sub' ? base * SUB_GAIN : kind === 'count' ? 0.7 : base;
  const fn = voices[voice] || voices.click;
  return fn(ctx, out, Math.max(time, ctx.currentTime), level, kind, g);
}

/** Gentle two-note chime for the end of a practice block. */
export function playChime(ctx, out, when = ctx.currentTime + 0.02) {
  const nodes = [];
  for (const [dt, base] of [[0, 660], [0.42, 880]]) {
    for (const [ratio, gain] of [[1, 0.42], [2.01, 0.14], [3.02, 0.06]]) {
      nodes.push(osc(ctx, out, when + dt, { freq: base * ratio, peak: gain, decay: 2.2, attack: 0.012 }));
    }
  }
  return nodes;
}

/** Soft tick when you tap the dot to set the tempo while stopped. */
export function playTap(ctx, out) {
  return voices.click(ctx, out, ctx.currentTime + 0.005, 1, 'beat', 0.35);
}
