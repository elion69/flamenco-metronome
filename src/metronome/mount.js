// mount.js: the screen. Everything that touches the DOM, audio and storage lives here;
// the timing, rhythm, trainer and log logic it uses are pure modules with tests.
import { ICONS } from './icons.js';
import { markingFor, clampBpm, createTapTempo, BPM_MIN, BPM_MAX } from './tempo.js';
import { METERS, SUBDIVISIONS, SEVEN_GROUPINGS, nextLevel, meterById, subdivisionById } from './rhythm.js';
import { PALOS, paloById } from './palos.js';
import { speedBpm, gapSilent, describeSpeed, describeGap } from './trainers.js';
import * as Timer from './practice-timer.js';
import { createPracticeLog, minutesOn, bestBpm, toCsv, toText } from './practice-log.js';
import {
  load, save, effectivePattern, levelsKey, isEdited, countInLength, KITS, VOICES,
  loadPresets, savePresets, presetFrom, applyPreset, upsertPreset, starterPresets, PRESETS_KEY,
} from './state.js';
import { createOutput, createKeepAlive, playChime, playTap, playClick } from './sounds.js';
import { createScheduler } from './scheduler.js';
import { createWakeLock } from './wake.js';
import { createBackgroundPlayer } from './background.js';
import { createTray } from '../tray.js';
import { dayKey } from '../activity/activity-core.js';
import { createOutbox, idbStore, startFlushing } from '../activity/outbox.js';

export const VERSION = '1.4.2';
const TIMER_KEY = 'metronome.timer.v1';
const LEDGER_KEY = 'activity.ledger.v1'; // shared with the Counter and Interval Timer: { url, key }
const HOLD_MS = 450;
const NS = 'http://www.w3.org/2000/svg';
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } })();

// ---- tiny DOM helpers ----------------------------------------------------------

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

function s(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  return el;
}

function vibrate(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* not supported */ }
}

function readJson(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full */ }
}

function readLedger() {
  const v = readJson(LEDGER_KEY, null);
  return v && typeof v.url === 'string' && v.url.startsWith('https://') && typeof v.key === 'string' ? v : null;
}

const paloName = (id) => paloById(id).label;
const PALO_NAMES = Object.fromEntries(PALOS.map((p) => [p.id, p.label]));

// ---- the app ---------------------------------------------------------------------

export function mount(root) {
  let state = load();
  let presets = loadPresets();
  if (localStorage.getItem(PRESETS_KEY) == null) { presets = starterPresets(); savePresets(presets); }
  let timer = readJson(TIMER_KEY, null) || Timer.newTimer(state.timer.mode, state.timer.minutes);

  // audio
  let ctx = null;
  let output = null;
  let keepAlive = null;
  function context() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC({ latencyHint: 'interactive' });
      output = createOutput(ctx, state.volume);
      keepAlive = createKeepAlive(ctx);
      ctx.addEventListener?.('statechange', () => {
        if (ctx.state === 'interrupted' || (ctx.state === 'suspended' && scheduler.running)) ctx.resume().catch(() => {});
      });
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume().catch(() => {});
    return { ctx, out: output.input };
  }
  const latency = () => (ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0) + (Number(state.latencyMs) || 0) / 1000;

  // shared activity log
  let outbox = null;
  if (typeof indexedDB !== 'undefined') {
    try {
      outbox = createOutbox({ store: idbStore(), getLedger: readLedger });
      startFlushing(outbox);
    } catch { outbox = null; }
  }
  let waiting = 0;
  async function refreshWaiting() {
    try { waiting = outbox ? await outbox.waiting() : 0; } catch { waiting = 0; }
    if (openSheet === 'log') renderSheet();
  }
  const log = createPracticeLog({
    tz: TZ,
    emit: (ev) => {
      if (!outbox) return;
      outbox.add(ev).then(() => outbox.flush()).then(refreshWaiting).catch(() => {});
    },
  });
  log.tick();

  // the click
  let pattern = effectivePattern(state);
  let liveBpm = state.bpm;
  const visuals = [];
  const scheduler = createScheduler({
    context,
    plan: () => ({
      pattern,
      subdivision: state.subdivision,
      bpmAt: (bar, sec) => speedBpm(state.speed, bar, sec, state.bpm),
      silentBar: (bar) => gapSilent(state.gap, bar),
      dropChance: Math.min(0.9, Math.max(0, (Number(state.dropPct) || 0) / 100)),
      countIn: countInLength(state, pattern),
    }),
    voiceFor: (level, kind) => {
      const kit = state.sounds[state.mode === 'compas' ? 'compas' : 'meter'];
      if (kind === 'count') return 'beep';
      if (kind === 'sub') return kit.sub;
      return level >= 3 ? kit.strong : level === 2 ? kit.accent : kit.normal;
    },
    onPosition: (ev) => {
      // The log is fed from booking, not from the screen, so it keeps counting with the screen off.
      if (!ev.countIn && ev.index === 0) log.update(snap(ev.bpm));
      if (document.visibilityState !== 'hidden' && visuals.length < 400) visuals.push(ev);
    },
    onRewind: (t) => { for (let i = visuals.length - 1; i >= 0; i -= 1) if (visuals[i].time >= t) visuals.splice(i, 1); },
  });
  const wake = createWakeLock();
  // The notification's play and pause buttons drive the click too.
  const bg = createBackgroundPlayer({
    onPlay: () => { if (!scheduler.running) start(); },
    onPause: () => { if (scheduler.running) stop(); },
  });
  const bgMeta = () => ({
    title: `${Math.round(scheduler.running ? liveBpm : currentBase())} BPM`,
    artist: state.mode === 'compas' ? paloName(state.palo) : meterById(state.meter).label,
  });
  const tapper = createTapTempo();

  // ---- state changes ----------------------------------------------------------

  function set(patch, { rewind = true } = {}) {
    state = { ...state, ...patch };
    save(state);
    pattern = effectivePattern(state);
    // Show a new tempo at once. While the speed trainer runs, the face follows the trainer instead.
    if (!scheduler.running || !state.speed.on) liveBpm = state.speed.on ? state.speed.start : state.bpm;
    if (scheduler.running && rewind) scheduler.rewind();
    if ('volume' in patch) output?.setVolume(state.volume);
    if ('theme' in patch) applyTheme();
    if ('wake' in patch && scheduler.running) wake.setActive(state.wake);
    if ('background' in patch && scheduler.running) { if (state.background) bg.start(bgMeta()); else bg.stop(); }
    render();
    if (openSheet) renderSheet();
  }

  function setBpm(bpm) {
    const b = clampBpm(bpm);
    if (state.speed.on) set({ speed: { ...state.speed, start: b }, preset: state.preset });
    else set({ bpm: b });
    remember();
  }

  /** Remember the tempo per palo, and for meters, so switching back puts you where you were. */
  function remember() {
    if (state.mode === 'compas') state.paloBpm = { ...state.paloBpm, [state.palo]: state.bpm };
    else state.meterBpm = state.bpm;
    save(state);
  }

  function setMode(mode) {
    if (mode === state.mode) return;
    remember();
    const bpm = mode === 'compas' ? (state.paloBpm[state.palo] ?? paloById(state.palo).bpm) : (state.meterBpm ?? state.bpm);
    set({ mode, bpm, preset: '' });
  }

  function setPalo(id) {
    remember();
    set({ palo: id, mode: 'compas', bpm: state.paloBpm[id] ?? paloById(id).bpm, preset: '' });
  }

  function snap(bpm = liveBpm) {
    return {
      bpm, mode: state.mode, meter: state.mode === 'compas' ? null : state.meter,
      palo: state.mode === 'compas' ? state.palo : null, subdivision: state.subdivision,
      preset: state.preset, label: state.mode === 'compas' ? paloName(state.palo) : state.meter,
    };
  }

  function setTimer(next) {
    timer = next;
    writeJson(TIMER_KEY, timer);
    renderClock();
  }

  // ---- start / stop -------------------------------------------------------------

  function start(at) {
    if (state.tray && tray.permission === 'default') tray.ask().then(updateTray);
    context();
    setTimer(Timer.start(timer, Date.now())); // a finished block starts fresh
    scheduler.start(at);
    syncKeepAlive();
    wake.setActive(state.wake);
    if (state.background) bg.start(bgMeta());
    log.start(snap(state.speed.on ? state.speed.start : state.bpm));
    try { navigator.storage?.persist?.(); } catch { /* fine */ }
    render();
    updateTray();
  }

  function stop({ keepTimer = false } = {}) {
    scheduler.stop();
    keepAlive?.stop();
    bg.stop();
    wake.setActive(false);
    log.stop(snap());
    if (state.timer.followClick && !keepTimer) setTimer(Timer.pause(timer, Date.now()));
    lastPos = null;
    render();
    updateTray();
  }

  // ---- notification bar ----------------------------------------------------------
  // While the click plays with "Keep playing when you leave the app" on, Android already shows a
  // media notification with a pause button, so this one stays out of the way. Otherwise one quiet
  // line says it is playing (tempo, palo or meter) or that the app is open in the background.
  const tray = createTray({ tag: 'metronome' });
  function updateTray() {
    if (!state.tray || !tray.allowed()) { tray.clear(); return; }
    const what = state.mode === 'compas' ? paloName(state.palo) : meterById(state.meter).label;
    const bpm = Math.round(scheduler.running ? liveBpm : currentBase());
    if (scheduler.running && state.background) tray.clear();
    else if (scheduler.running) tray.show('Metronome · playing', `${bpm} BPM · ${what}`);
    else if (document.visibilityState === 'hidden') tray.show('Metronome', `Open · ${bpm} BPM · ${what} · tap to come back`);
    else tray.clear();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tray.reset();
    updateTray();
  });
  window.addEventListener('pagehide', () => { if (!scheduler.running) tray.clear(); });

  // The screen-off keep-alive bed only runs while the app is out of sight (screen off, another
  // app, camera). With the app on screen only the clicks play, so the speaker is quiet between them.
  function syncKeepAlive() {
    if (!keepAlive) return;
    if (scheduler.running && document.visibilityState === 'hidden') keepAlive.start();
    else keepAlive.stop();
  }
  document.addEventListener('visibilitychange', syncKeepAlive);

  function toggle() {
    if (scheduler.running) stop();
    else start();
  }

  // ---- tap tempo on the dot -------------------------------------------------------

  function tapAt(eventTimeStamp) {
    const r = tapper.tap(eventTimeStamp);
    const { ctx: c, out } = context();
    if (!scheduler.running) playTap(c, out);
    if (r.bpm) {
      setBpm(r.bpm);
      tapInfo = `tap ${r.taps}`;
    } else {
      tapInfo = 'tap again';
    }
    // where this tap falls on the audio clock, minus output delay, so the next click lands on your beat
    const audioNow = c.currentTime - Math.max(0, performance.now() - eventTimeStamp) / 1000;
    if (scheduler.running && r.bpm && r.taps >= 3) scheduler.realignTo(audioNow - latency());
    if (!scheduler.running && state.startOnTaps && r.bpm && r.taps >= 4) {
      start(audioNow + 60 / r.exact - latency());
      tapper.reset();
    }
    clearTimeout(tapInfoTimer);
    tapInfoTimer = setTimeout(() => { tapInfo = ''; renderFace(); }, 2200);
    renderFace();
  }
  let tapInfo = '';
  let tapInfoTimer = null;

  // ---- layout -----------------------------------------------------------------------

  const themeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Light or dark', onclick: () => set({ theme: state.theme === 'dark' ? 'light' : 'dark' }) });
  const menuBtn = h('button', { class: 'icon-btn', 'aria-label': 'Settings', html: ICONS.menu, onclick: () => open('settings') });
  const clockTime = h('span', { class: 'clock-time' });
  const clockCap = h('span', { class: 'clock-cap' });
  const clock = h('button', { class: 'clock', 'aria-label': 'Practice timer: tap to start or pause, hold to reset' }, clockTime, clockCap);
  pressable(clock, { onTap: () => toggleTimer(), onHold: () => { setTimer(Timer.reset(timer)); vibrate(20); } });

  const svg = s('svg', { class: 'ring', viewBox: '-20 -20 380 380', role: 'img' });
  const faceBpm = h('span', { class: 'face-bpm' });
  const faceMark = h('span', { class: 'face-mark' });
  const faceHint = h('span', { class: 'face-hint' });
  const face = h('button', { class: 'face', 'aria-label': 'Tap to set the tempo. Hold to start or stop.' }, faceBpm, faceMark, faceHint);
  const stage = h('div', { class: 'stage' }, h('div', { class: 'ring-wrap' }, svg, face));
  pressable(face, {
    hold: () => state.dotTap === 'tempo',
    onTap: (ts) => (state.dotTap === 'tempo' ? tapAt(ts) : toggle()),
    onHold: () => { vibrate(25); toggle(); },
    onPressStart: () => holdArc?.classList.add('is-holding'),
    onPressEnd: () => holdArc?.classList.remove('is-holding'),
    immediate: true,
  });

  const info = h('div', { class: 'info' });
  const bpmInput = h('input', {
    class: 'bpm-input', type: 'number', inputmode: 'numeric', min: BPM_MIN, max: BPM_MAX, 'aria-label': 'BPM',
    onchange: (e) => setBpm(e.target.value),
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onfocus: (e) => e.target.select(),
  });
  const nudge = (d) => h('button', { class: 'nudge', 'aria-label': `${d > 0 ? 'plus' : 'minus'} ${Math.abs(d)} BPM` }, `${d > 0 ? '+' : '−'}${Math.abs(d)}`);
  const nudges = h('div', { class: 'nudges' });
  for (const d of [-5, -1]) nudges.append(repeatable(nudge(d), () => setBpm(currentBase() + d)));
  nudges.append(h('label', { class: 'bpm-box' }, bpmInput, h('span', { class: 'bpm-unit' }, 'BPM')));
  for (const d of [1, 5]) nudges.append(repeatable(nudge(d), () => setBpm(currentBase() + d)));

  const chips = h('div', { class: 'chips' });
  const chipEls = {};
  for (const [id, k] of [['rhythm', 'Rhythm'], ['sound', 'Sound'], ['timer', 'Timer'], ['trainer', 'Trainer'], ['presets', 'Presets'], ['log', 'Log']]) {
    const v = h('span', { class: 'chip-v' });
    chipEls[id] = v;
    chips.append(h('button', { class: 'chip', onclick: () => open(id) }, h('span', { class: 'chip-k' }, k), v));
  }

  const tapBtn = h('button', { class: 'round', 'aria-label': 'Tap tempo', html: ICONS.tap });
  pressable(tapBtn, { onTap: (ts) => tapAt(ts), immediate: true });
  const playBtn = h('button', { class: 'play', 'aria-label': 'Start or stop', onclick: () => toggle() });
  const modeBtn = h('button', { class: 'round mode-btn', 'aria-label': 'Switch between meter and compás', onclick: () => setMode(state.mode === 'compas' ? 'meter' : 'compas') });
  const controls = h('div', { class: 'controls' }, tapBtn, playBtn, modeBtn);

  const app = h('div', { class: 'app' },
    h('header', { class: 'top' }, menuBtn, clock, themeBtn),
    stage, info, nudges, chips, controls);
  const sheetHost = h('div', { class: 'sheet-host' });
  const toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
  root.replaceChildren(app, sheetHost, toastEl);

  function currentBase() { return state.speed.on ? state.speed.start : state.bpm; }

  // ---- the ring ------------------------------------------------------------------------

  let posEls = [];
  let holdArc = null;
  let ringKey = '';
  let lastPos = null;

  function buildRing() {
    const key = JSON.stringify([state.mode, state.palo, state.meter, state.sevenGrouping, state.beatLights, pattern.levels]);
    if (key === ringKey) return;
    ringKey = key;
    svg.replaceChildren();
    posEls = [];
    const C = 170;
    const R = 140;
    svg.append(s('circle', { cx: C, cy: C, r: R, class: 'ring-track' }));
    const n = pattern.counts;
    const compas = pattern.kind === 'compas';
    if (state.beatLights) {
      for (let p = 0; p < n; p += 1) {
        // compás: count 12 (or the last count) sits at the top, like the reloj. Meter: beat 1 at the top.
        const slot = compas ? (p + 1) % n : p;
        const a0 = (slot / n) * Math.PI * 2 - Math.PI / 2;
        const level = pattern.levels[p];
        const g = s('g', { class: `pos lvl-${level}${pattern.plain ? ' is-plain' : ''}`, 'data-pos': p });
        if (compas || n > 7) {
          const x = C + R * Math.cos(a0);
          const y = C + R * Math.sin(a0);
          const r = level >= 2 ? 22 : 18;
          g.append(s('circle', { cx: x, cy: y, r: 30, class: 'hit' }));
          g.append(s('circle', { cx: x, cy: y, r, class: 'dot' }));
          const t = s('text', { x, y: y + 1, class: 'dot-label', 'dominant-baseline': 'middle', 'text-anchor': 'middle' });
          t.textContent = pattern.labels[p];
          g.append(t);
          const beat = pattern.beatLabels?.[p + 1];
          if (beat) {
            const bl = s('text', { x: C + 112 * Math.cos(a0), y: C + 112 * Math.sin(a0) + 1, class: 'beat-label', 'dominant-baseline': 'middle', 'text-anchor': 'middle' });
            bl.textContent = beat;
            g.append(bl);
          }
        } else {
          const gap = 0.06;
          const a1 = ((slot + 1) / n) * Math.PI * 2 - Math.PI / 2;
          const d = arcPath(C, R, a0 + gap, a1 - gap);
          g.append(s('path', { d, class: 'hit-arc' }));
          g.append(s('path', { d, class: 'arc' }));
          const mid = (a0 + a1) / 2;
          const t = s('text', { x: C + R * Math.cos(mid), y: C + R * Math.sin(mid) + 1, class: 'arc-label', 'dominant-baseline': 'middle', 'text-anchor': 'middle' });
          t.textContent = pattern.labels[p];
          g.append(t);
        }
        if (!pattern.plain) {
          g.addEventListener('click', () => {
            const levels = [...pattern.levels];
            levels[p] = nextLevel(levels[p]);
            set({ levels: { ...state.levels, [levelsKey(state)]: levels } });
            vibrate(10);
          });
        }
        svg.append(g);
        posEls[p] = g;
      }
    }
    holdArc = s('circle', { cx: C, cy: C, r: 104, class: 'hold-arc', pathLength: 100 });
    svg.append(holdArc);
  }

  function arcPath(c, r, a0, a1) {
    const x0 = c + r * Math.cos(a0); const y0 = c + r * Math.sin(a0);
    const x1 = c + r * Math.cos(a1); const y1 = c + r * Math.sin(a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }

  // ---- render --------------------------------------------------------------------------

  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', state.theme === 'light' ? '#f2f2f2' : '#000000');
  }

  function renderFace() {
    const bpm = scheduler.running ? liveBpm : currentBase();
    faceBpm.textContent = String(Math.round(bpm));
    faceMark.textContent = markingFor(bpm);
    let hint;
    if (tapInfo) hint = tapInfo;
    else if (state.dotTap === 'tempo') hint = scheduler.running ? 'hold to stop' : 'tap tempo · hold to start';
    else hint = scheduler.running ? 'tap to stop' : 'tap to start';
    faceHint.textContent = hint;
    face.classList.toggle('is-running', scheduler.running);
  }

  function renderClock() {
    const r = Timer.read(timer, Date.now());
    clockTime.textContent = r.over ? `+${Timer.formatClock(r.ms)}` : Timer.formatClock(r.ms, { roundUp: r.mode === 'down' });
    let cap;
    if (r.mode === 'down') {
      const mins = Math.round(timer.durationMs / 60000);
      const blk = state.timer.repeat ? `block ${(timer.rounds || 0) + 1} · ${mins} min · repeat` : `${mins} min block`;
      if (r.over) cap = r.running ? `over the ${mins} min block · hold to reset` : 'over · paused · tap to go on';
      else cap = r.done ? 'block done · hold to reset' : r.running ? blk : r.elapsedMs ? 'paused · tap to go on' : `${blk} · tap to start`;
    } else {
      cap = r.running ? 'stopwatch' : r.ms ? 'stopwatch paused' : 'stopwatch · tap to start';
    }
    clockCap.textContent = cap;
    clock.classList.toggle('is-running', r.running);
    clock.classList.toggle('is-done', !!r.done);
    clock.classList.toggle('is-over', !!r.over);
  }

  function render() {
    applyTheme();
    themeBtn.innerHTML = state.theme === 'dark' ? ICONS.sun : ICONS.moon;
    buildRing();
    renderFace();
    renderClock();
    const bpmShown = scheduler.running ? liveBpm : currentBase();
    if (document.activeElement !== bpmInput) bpmInput.value = String(Math.round(bpmShown));
    const sub = subdivisionById(state.subdivision);
    const what = state.mode === 'compas' ? paloName(state.palo) : meterById(state.meter).label;
    const eighth = state.mode !== 'compas' && meterById(state.meter).eighths ? ' · ♪ = BPM' : '';
    const trainer = [state.speed.on && 'speed trainer', state.gap.on && 'gap trainer', state.dropPct > 0 && `drop ${state.dropPct}%`].filter(Boolean).join(' · ');
    info.replaceChildren(
      h('span', { class: 'info-main' }, `${what}${state.subdivision !== 'quarter' ? ` · ${sub.label}` : ''}${eighth}`),
      ...(trainer ? [h('span', { class: 'info-sub' }, trainer)] : []), // replaceChildren would print a null as "null"
    );
    chipEls.rhythm.textContent = state.mode === 'compas' ? paloName(state.palo) : meterById(state.meter).label;
    const kit = state.sounds[state.mode === 'compas' ? 'compas' : 'meter'];
    chipEls.sound.textContent = KITS[kit.kit] && sameKit(kit) ? KITS[kit.kit].label : 'Custom';
    chipEls.timer.textContent = state.timer.mode === 'up' ? 'Stopwatch' : `${state.timer.minutes} min`;
    chipEls.trainer.textContent = state.speed.on && state.gap.on ? 'Speed + gap' : state.speed.on ? 'Speed' : state.gap.on ? 'Gap' : state.dropPct > 0 ? 'Drop' : 'Off';
    chipEls.presets.textContent = state.preset || 'None';
    chipEls.log.textContent = `${todayMinutes()} min today`;
    playBtn.innerHTML = scheduler.running ? ICONS.stop : ICONS.play;
    playBtn.classList.toggle('is-running', scheduler.running);
    modeBtn.innerHTML = state.mode === 'compas' ? ICONS.bars : ICONS.ring;
    modeBtn.setAttribute('aria-label', state.mode === 'compas' ? 'Switch to meter' : 'Switch to compás');
    modeBtn.dataset.label = state.mode === 'compas' ? 'Meter' : 'Compás';
    tapBtn.hidden = state.dotTap === 'tempo';
    face.setAttribute('aria-label', state.dotTap === 'tempo' ? 'Tap to set the tempo. Hold to start or stop.' : 'Tap to start or stop.');
    if (scheduler.running) bg.update(bgMeta());
  }

  function sameKit(kit) {
    const k = KITS[kit.kit];
    return k && k.strong === kit.strong && k.accent === kit.accent && k.normal === kit.normal && k.sub === kit.sub;
  }

  function todayMinutes() {
    const t = Date.now();
    const day = dayKey(t, { tz: TZ });
    const o = log.openSession();
    return minutesOn(log.history(), day, o, o ? dayKey(o.startedMs, { tz: TZ }) : null);
  }

  // ---- the beat loop (visuals, haptics, timer) -----------------------------------------------

  function frame() {
    if (ctx && visuals.length) {
      const now = ctx.currentTime - latency();
      let ev = null;
      while (visuals.length && visuals[0].time <= now) ev = visuals.shift();
      if (ev) showPosition(ev);
    }
    requestAnimationFrame(frame);
  }

  function showPosition(ev) {
    if (ev.bpm !== liveBpm) {
      liveBpm = ev.bpm;
      renderFace();
      if (document.activeElement !== bpmInput) bpmInput.value = String(Math.round(liveBpm));
    }
    if (lastPos != null) posEls[lastPos]?.classList.remove('is-now');
    if (ev.countIn) {
      tapInfo = `count-in ${ev.label}`;
      renderFace();
      lastPos = null;
    } else {
      if (tapInfo.startsWith('count-in')) { tapInfo = ''; renderFace(); }
      posEls[ev.pos]?.classList.add('is-now');
      lastPos = ev.pos;
    }
    face.classList.toggle('is-silent', !!ev.silent);
    if (state.flash && !ev.silent && ev.level > 0) flash(ev.level, ev.duration);
    if (state.haptics && !ev.silent && ev.level > 0) vibrate(ev.level >= 3 ? 35 : ev.level === 2 ? 22 : 10);
  }

  function flash(level, dur) {
    const ms = Math.max(60, Math.min(220, dur * 600));
    face.animate?.(
      // Brightness only. Animating transform here would replace the face's centering translate and throw it off-center.
      [{ filter: `brightness(${level >= 3 ? 1.9 : level === 2 ? 1.55 : 1.25})` }, { filter: 'brightness(1)' }],
      { duration: ms, easing: 'ease-out' },
    );
  }

  function toggleTimer() {
    const now = Date.now();
    if (Timer.isRunning(timer)) setTimer(Timer.pause(timer, now));
    else setTimer(Timer.start(timer, now));
  }

  setInterval(() => {
    renderClock();
    const r = Timer.read(timer, Date.now());
    if (r.finished) {
      const mins = Math.round(timer.durationMs / 60000);
      if (state.timer.chime) { const { ctx: c, out } = context(); playChime(c, out); }
      vibrate([180, 90, 180]);
      if (state.timer.repeat) {
        // Repeat: chime, then the next block starts at once. The click keeps going.
        setTimer(Timer.repeat(timer, Date.now()));
        if (state.timer.autoStop && scheduler.running) stop({ keepTimer: true }); // the next block runs on
        toast(`Block ${timer.rounds} done · block ${timer.rounds + 1} started`);
      } else if (state.timer.overtime) {
        // Overtime: chime, then keep counting up past zero so you can see how far you went over.
        // "Stop the click at the end" still applies: the click can stop while the clock counts on.
        setTimer(Timer.startOver(timer));
        if (state.timer.autoStop && scheduler.running) stop({ keepTimer: true }); // the overtime count runs on
        toast(`${mins} minute block done · counting over`);
      } else {
        setTimer(Timer.markFired(timer, Date.now()));
        if (state.timer.autoStop && scheduler.running) stop();
        toast(`${mins} minute block done`);
      }
      if (openSheet === 'timer') renderSheet();
    }
  }, 250);

  setInterval(() => {
    const ev = log.tick();
    if (ev) toast('Practice session logged');
    chipEls.log.textContent = `${todayMinutes()} min today`;
  }, 30_000);

  // ---- sheets --------------------------------------------------------------------------------

  let openSheet = null;
  let sheetEl = null;

  function open(id) {
    openSheet = id;
    sheetHost.replaceChildren();
    const backdrop = h('div', { class: 'sheet-backdrop', onclick: close });
    sheetEl = h('section', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' });
    sheetHost.append(backdrop, sheetEl);
    renderSheet();
    requestAnimationFrame(() => sheetHost.classList.add('is-open'));
    if (id === 'log') refreshWaiting();
  }

  function close() {
    openSheet = null;
    sheetHost.classList.remove('is-open');
    setTimeout(() => { if (!openSheet) sheetHost.replaceChildren(); }, 220);
  }

  // While a +/- button is held, rebuilding the sheet would destroy that button mid-press and
  // strand its repeat timer (the numbers then bounced between old and new values and the
  // page bogged down). So rebuilds wait until the finger lifts.
  let holding = 0;
  let renderPending = false;
  function renderSheet() {
    if (!sheetEl || !openSheet) return;
    if (holding) { renderPending = true; return; }
    const scroll = sheetEl.querySelector('.sheet-body')?.scrollTop || 0;
    const titles = { rhythm: 'Rhythm', sound: 'Sound', timer: 'Practice timer', trainer: 'Trainers', presets: 'Presets', log: 'Practice log', settings: 'Settings' };
    const body = h('div', { class: 'sheet-body' });
    ({ rhythm: rhythmSheet, sound: soundSheet, timer: timerSheet, trainer: trainerSheet, presets: presetSheet, log: logSheet, settings: settingsSheet })[openSheet](body);
    sheetEl.replaceChildren(
      h('div', { class: 'sheet-handle' }),
      h('div', { class: 'sheet-head' }, h('h2', { class: 'sheet-title' }, titles[openSheet]), h('button', { class: 'icon-btn', 'aria-label': 'Close', html: ICONS.close, onclick: close })),
      body,
    );
    body.scrollTop = scroll;
  }

  // form pieces
  const row = (label, ...control) => h('div', { class: 'row' }, label ? h('div', { class: 'row-label' }, label) : null, ...control);
  const note = (text) => h('p', { class: 'note' }, text);
  function seg(options, value, onPick) {
    return h('div', { class: 'seg', role: 'group' }, options.map(([v, label]) =>
      h('button', { class: v === value ? 'is-on' : '', 'aria-pressed': String(v === value), onclick: () => onPick(v) }, label)));
  }
  function grid(options, value, onPick) {
    return h('div', { class: 'grid' }, options.map(([v, label]) =>
      h('button', { class: `opt${v === value ? ' is-on' : ''}`, 'aria-pressed': String(v === value), onclick: () => onPick(v) }, label)));
  }
  function toggleRow(label, on, onSet, sub) {
    return h('div', { class: 'row row-toggle' },
      h('div', { class: 'row-text' }, h('div', { class: 'row-label' }, label), sub ? h('div', { class: 'row-sub' }, sub) : null),
      h('button', { class: `switch${on ? ' is-on' : ''}`, role: 'switch', 'aria-checked': String(!!on), 'aria-label': label, onclick: () => onSet(!on) }, h('span')));
  }
  function stepper(label, value, onSet, { min = 0, max = 999, step = 1, unit = '' } = {}) {
    let cur = Number(value);
    const clamp = (v) => Math.min(max, Math.max(min, Math.round(v)));
    const input = h('input', {
      type: 'number', inputmode: 'numeric', min, max, value,
      onchange: (e) => { cur = clamp(Number(e.target.value) || min); input.value = String(cur); onSet(cur); },
    });
    // The buttons work from the live value, so a held button counts on smoothly.
    const nudge = (d) => {
      const n = clamp(cur + d);
      if (n === cur) return;
      cur = n;
      input.value = String(n);
      onSet(n);
    };
    return h('div', { class: 'row row-stepper' },
      h('div', { class: 'row-label' }, label),
      h('div', { class: 'stepper' },
        repeatable(h('button', { class: 'step', 'aria-label': `less ${label}`, html: ICONS.minus }), () => nudge(-step)),
        h('label', { class: 'step-val' }, input, unit ? h('span', { class: 'step-unit' }, unit) : null),
        repeatable(h('button', { class: 'step', 'aria-label': `more ${label}`, html: ICONS.plus }), () => nudge(step))));
  }
  const pill = (label, onclick, cls = '') => h('button', { class: `pill ${cls}`, onclick }, label);

  function rhythmSheet(body) {
    body.append(row('Mode', seg([['meter', 'Meter'], ['compas', 'Compás']], state.mode, setMode)));
    if (state.mode === 'compas') {
      body.append(row('Palo', grid(PALOS.map((p) => [p.id, p.label]), state.palo, setPalo)));
      body.append(note(paloById(state.palo).note));
    } else {
      body.append(row('Beats per bar', grid(METERS.map((m) => [m.id, m.id === 'plain' ? '0 · plain' : m.label]), state.meter, (id) => set({ meter: id, preset: '' }))));
      if (state.meter === '7/8') body.append(row('7/8 grouping', seg(Object.keys(SEVEN_GROUPINGS).map((g) => [g, g]), state.sevenGrouping, (g) => set({ sevenGrouping: g }))));
      const m = meterById(state.meter);
      if (m.note) body.append(note(m.note));
      if (m.eighths) body.append(note('Each click is an eighth note (♪ = BPM).'));
    }
    body.append(row('Subdivision', grid(SUBDIVISIONS.map((x) => [x.id, x.label]), state.subdivision, (id) => set({ subdivision: id }))));
    body.append(note('Tap a beat on the ring to cycle it: normal, accent, strong, muted.'));
    if (isEdited(state)) {
      body.append(row(null, pill('Reset accents to the preset', () => {
        const levels = { ...state.levels };
        delete levels[levelsKey(state)];
        set({ levels });
      })));
    }
    body.append(toggleRow('Beat lights on the ring', state.beatLights, (v) => set({ beatLights: v })));
    body.append(toggleRow('Count-in', state.countIn, (v) => set({ countIn: v }), 'One bar of beeps first (4 counts in compás)'));
  }

  function soundSheet(body) {
    const mode = state.mode === 'compas' ? 'compas' : 'meter';
    const kit = state.sounds[mode];
    const setKit = (patch) => set({ sounds: { ...state.sounds, [mode]: { ...kit, ...patch } } });
    body.append(note(`Sounds for ${mode === 'compas' ? 'compás' : 'meter'} mode. Each mode keeps its own.`));
    body.append(row('Kit', grid(Object.entries(KITS).map(([id, k]) => [id, k.label]), sameKit(kit) ? kit.kit : '', (id) => {
      const { label, ...levels } = KITS[id];
      setKit({ kit: id, ...levels, label });
      preview();
    })));
    for (const [lvl, label] of [['strong', 'Strong beat'], ['accent', 'Accent'], ['normal', 'Normal beat'], ['sub', 'Subdivision']]) {
      const sel = h('select', { class: 'select', 'aria-label': label, onchange: (e) => { setKit({ [lvl]: e.target.value }); preview(); } },
        VOICES.map(([id, name]) => h('option', { value: id, selected: kit[lvl] === id }, name)));
      body.append(row(label, sel));
    }
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: state.volume, class: 'range', 'aria-label': 'Volume', oninput: (e) => { state.volume = Number(e.target.value); output?.setVolume(state.volume); }, onchange: () => set({ volume: state.volume }) });
    body.append(row('Volume', vol));
    body.append(row(null, pill('Play a sample bar', preview)));
  }

  function preview() {
    const { ctx: c, out } = context();
    if (scheduler.running) return;
    const kit = state.sounds[state.mode === 'compas' ? 'compas' : 'meter'];
    let t = c.currentTime + 0.05;
    for (const [level, voice] of [[3, kit.strong], [1, kit.normal], [2, kit.accent], [1, kit.normal]]) {
      playClick(c, out, { time: t, level, kind: 'beat', voice });
      playClick(c, out, { time: t + 0.18, level: 1, kind: 'sub', voice: kit.sub });
      t += 0.36;
    }
  }

  function timerSheet(body) {
    const tcfg = state.timer;
    const setT = (patch, resetClock = false) => {
      set({ timer: { ...tcfg, ...patch } }, { rewind: false });
      if (resetClock) setTimer(Timer.setMinutes(Timer.setMode(timer, state.timer.mode), state.timer.minutes));
      renderSheet();
    };
    body.append(row('Type', seg([['down', 'Countdown'], ['up', 'Stopwatch']], tcfg.mode, (m) => setT({ mode: m }, true))));
    if (tcfg.mode === 'down') {
      body.append(row('Block', grid([5, 10, 15, 20, 30, 45].map((m) => [m, `${m} min`]), tcfg.minutes, (m) => setT({ minutes: m }, true))));
      body.append(stepper('Custom', tcfg.minutes, (m) => setT({ minutes: m }, true), { min: 1, max: 180, unit: 'min' }));
      body.append(toggleRow('Gentle chime at the end', tcfg.chime, (v) => setT({ chime: v })));
      body.append(toggleRow('Repeat', tcfg.repeat, (v) => setT({ repeat: v }), 'At zero it chimes and starts the next block by itself'));
      if (!tcfg.repeat) body.append(toggleRow('Keep counting past zero', tcfg.overtime, (v) => setT({ overtime: v }), 'At zero it chimes and the clock counts up (+1:30) so you see how far over you went'));
      body.append(toggleRow('Stop the click at the end', tcfg.autoStop, (v) => setT({ autoStop: v }),
        tcfg.repeat || tcfg.overtime ? 'On: the click stops at zero and the clock keeps going. Off: both keep going' : undefined));
    }
    body.append(toggleRow('Pause the timer when the click stops', tcfg.followClick, (v) => setT({ followClick: v }), 'Off: the block keeps running while you rest or talk'));
    const r = Timer.read(timer, Date.now());
    body.append(row(null,
      pill(r.running ? 'Pause' : 'Start', () => { toggleTimer(); renderSheet(); }, 'primary'),
      pill('Reset', () => { setTimer(Timer.reset(timer)); renderSheet(); })));
    body.append(note(`The timer starts by itself when you start the click. Tap the clock to pause, hold it to reset. Version ${VERSION}.`));
  }

  function trainerSheet(body) {
    const sp = state.speed;
    const setS = (patch) => set({ speed: { ...sp, ...patch } });
    body.append(toggleRow('Speed trainer', sp.on, (v) => setS(v ? { on: true, start: state.bpm, target: Math.min(BPM_MAX, Math.max(sp.target, state.bpm + 20)) } : { on: false }), describeSpeed(sp)));
    if (sp.on) {
      body.append(stepper('Start', sp.start, (v) => setS({ start: v }), { min: BPM_MIN, max: BPM_MAX, unit: 'BPM' }));
      body.append(stepper('Target', sp.target, (v) => setS({ target: v }), { min: BPM_MIN, max: BPM_MAX, unit: 'BPM' }));
      body.append(stepper('Step', sp.step, (v) => setS({ step: v }), { min: 1, max: 40, unit: 'BPM' }));
      body.append(stepper('Every', sp.every, (v) => setS({ every: v }), { min: 1, max: 64, unit: sp.unit === 'minutes' ? 'min' : 'bars' }));
      body.append(row('Count by', seg([['bars', 'Bars'], ['minutes', 'Minutes']], sp.unit, (u) => setS({ unit: u }))));
      body.append(row('At the target', seg([['hold', 'Hold'], ['restart', 'Start again']], sp.atTarget, (a) => setS({ atTarget: a }))));
      body.append(note('Steps land on the bar line. A bar of compás is one full cycle. Set the target below the start to ramp down.'));
    }
    const gp = state.gap;
    const setG = (patch) => set({ gap: { ...gp, ...patch } });
    body.append(toggleRow('Gap trainer', gp.on, (v) => setG({ on: v }), describeGap(gp)));
    if (gp.on) {
      body.append(stepper('Play', gp.play, (v) => setG({ play: v }), { min: 1, max: 32, unit: 'bars' }));
      body.append(stepper('Silent', gp.mute, (v) => setG({ mute: v }), { min: 1, max: 32, unit: 'bars' }));
      body.append(note('The ring keeps moving during the silent bars, so you can check where you land.'));
    }
    body.append(stepper('Random drop', state.dropPct, (v) => set({ dropPct: v }), { min: 0, max: 50, step: 5, unit: '%' }));
    body.append(note('Drops that share of beats at random, to test your inner pulse.'));
  }

  let pendingDelete = null;
  function presetSheet(body) {
    const name = h('input', { class: 'text', type: 'text', placeholder: 'Name, e.g. Soleá falseta', value: state.preset || '', maxlength: 60, 'aria-label': 'Preset name' });
    body.append(row('Save what you have now', name, pill('Save', () => {
      const n = name.value.trim();
      if (!n) { toast('Give the preset a name'); return; }
      presets = upsertPreset(presets, presetFrom(state, n));
      savePresets(presets);
      set({ preset: n }, { rewind: false });
      toast(`Saved ${n}`);
    }, 'primary')));
    body.append(note('A preset keeps the meter or palo, accents, subdivision, BPM, sounds, timer and trainers.'));
    const history = log.history();
    for (const p of presets) {
      const what = p.mode === 'compas' ? paloName(p.palo) : (p.meter === 'plain' ? 'Plain click' : p.meter);
      const best = bestBpm(history, p.name);
      const desc = `${what} · ${p.speed?.on ? `${p.speed.start}→${p.speed.target}` : p.bpm} BPM${p.timer?.mode === 'down' ? ` · ${p.timer.minutes} min` : ''}${best ? ` · best ${best}` : ''}`;
      const del = pendingDelete === p.name;
      body.append(h('div', { class: `preset${state.preset === p.name ? ' is-on' : ''}` },
        h('button', { class: 'preset-main', onclick: () => {
          const wasRunning = scheduler.running;
          set(applyPreset(state, p));
          setTimer(Timer.setMinutes(Timer.setMode(timer, state.timer.mode), state.timer.minutes));
          if (!wasRunning) close();
          toast(`Loaded ${p.name}`);
        } }, h('span', { class: 'preset-name' }, p.name), h('span', { class: 'preset-desc' }, desc)),
        h('button', { class: `pill small${del ? ' danger' : ''}`, onclick: () => {
          if (!del) { pendingDelete = p.name; renderSheet(); return; }
          presets = presets.filter((x) => x.name !== p.name);
          savePresets(presets);
          pendingDelete = null;
          if (state.preset === p.name) set({ preset: '' }, { rewind: false }); else renderSheet();
        } }, del ? 'Delete?' : 'Remove')));
    }
  }

  function logSheet(body) {
    const history = log.history();
    const t = Date.now();
    const today = dayKey(t, { tz: TZ });
    const weekAgo = dayKey(t - 6 * 86_400_000, { tz: TZ });
    const o = log.openSession();
    const week = Math.round(history.filter((e) => e.day >= weekAgo).reduce((sum, e) => sum + (e.active_s || 0), 0) / 60 + (o ? o.activeMs / 60000 : 0));
    body.append(h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, String(todayMinutes())), h('span', {}, 'min today')),
      h('div', { class: 'stat' }, h('b', {}, String(week)), h('span', {}, 'min this week')),
      h('div', { class: 'stat' }, h('b', {}, String(history.length)), h('span', {}, 'sessions'))));
    if (o) {
      body.append(note(`Session open: ${Math.round(o.activeMs / 60000)} min so far, ${o.bpmMin ?? o.bpmStart}-${o.bpmMax ?? o.bpmStart} BPM. It's logged 5 minutes after you stop, or now:`));
      body.append(row(null, pill('End session now', () => {
        const ev = log.endNow(snap());
        if (scheduler.running) stop();
        toast(ev ? 'Practice session logged' : 'Under a minute, so not logged');
        renderSheet();
      }, 'primary')));
    } else {
      body.append(note('Every practice over a minute is logged by itself: date, start and end, minutes, palo or meter, BPM range and preset.'));
    }
    const recent = history.slice(-12).reverse();
    if (recent.length) body.append(h('pre', { class: 'log-list' }, toText(recent, { names: PALO_NAMES })));
    body.append(row('Export',
      pill('Copy', async () => {
        try { await navigator.clipboard.writeText(toText(history, { names: PALO_NAMES })); toast('Copied'); } catch { toast('Copy did not work here'); }
      }),
      pill('CSV', () => download(`practice-log-${today}.csv`, toCsv(history), 'text/csv')),
      pill('JSON', () => download(`practice-log-${today}.json`, JSON.stringify(history, null, 2), 'application/json')),
      navigator.share ? pill('Share', () => navigator.share({ title: 'Practice log', text: toText(history.slice(-30), { names: PALO_NAMES }) }).catch(() => {})) : null));
    const ledger = readLedger();
    body.append(note(ledger
      ? `Shared activity log: connected. ${waiting} waiting to send.`
      : `Shared activity log: not connected yet. Sessions wait on the phone (${waiting} waiting) and go out once the ledger is set up in the Counter or the Interval Timer.`));
  }

  function settingsSheet(body) {
    body.append(row('Look', seg([['dark', 'Dark'], ['light', 'Light']], state.theme, (v) => set({ theme: v }))));
    body.append(row('The big dot', seg([['tempo', 'Tap tempo, hold to start'], ['startstop', 'Tap to start']], state.dotTap, (v) => set({ dotTap: v }))));
    body.append(toggleRow('Start after 4 taps', state.startOnTaps, (v) => set({ startOnTaps: v }), 'Count yourself in on the dot'));
    body.append(toggleRow('Flash the dot on the beat', state.flash, (v) => set({ flash: v })));
    body.append(toggleRow('Vibrate on the beat', state.haptics, (v) => set({ haptics: v })));
    body.append(toggleRow('Keep the screen awake while playing', state.wake, (v) => set({ wake: v }), wake.supported ? null : 'This browser cannot keep the screen on'));
    body.append(toggleRow('Keep playing when you leave the app', state.background, (v) => set({ background: v }, { rewind: false }),
      'Plays on when you switch apps, lock the phone or open the camera, with a pause button in your notifications. Like any music app, it can pause other music.'));
    body.append(toggleRow('Show in the notification bar', state.tray, (v) => { set({ tray: v }, { rewind: false }); if (v && tray.permission === 'default') tray.ask().then(updateTray); else updateTray(); },
      'Pull down to see that the metronome is open or playing. Tap it to come back.'));
    body.append(stepper('Bluetooth delay', state.latencyMs, (v) => set({ latencyMs: v }, { rewind: false }), { min: 0, max: 500, step: 10, unit: 'ms' }));
    body.append(note('With Bluetooth earbuds the sound arrives late. Raise this until the flash lines up with what you hear. Around 150 to 250 ms is common.'));
    body.append(note(`Metronome ${VERSION}. Works offline once opened. Sounds are made on the phone; nothing is downloaded.`));
    body.append(note(`Rotation: ${window.__rotation || 'unknown'} · screen ${screen.orientation?.type || '?'} · ${matchMedia('(display-mode: standalone)').matches ? 'installed app' : 'browser tab'}`));
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  let toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2400);
  }

  // ---- pointer helpers ------------------------------------------------------------------------

  /** Tap vs hold on one element. onTap gets the press time (for tap tempo accuracy). */
  function pressable(el, { onTap, onHold, hold = () => !!onHold, onPressStart, onPressEnd, immediate = false }) {
    let timerId = null;
    let held = false;
    let downAt = 0;
    let active = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      active = true;
      held = false;
      downAt = e.timeStamp;
      try { context(); } catch { /* audio not available */ }
      const canHold = hold();
      if (canHold) {
        onPressStart?.();
        timerId = setTimeout(() => { held = true; onPressEnd?.(); onHold?.(); }, HOLD_MS);
      }
      // Tap tempo wants the moment the finger lands, not when it lifts.
      if (immediate && !canHold) { active = false; onTap?.(downAt); }
    });
    const end = (e, cancelled) => {
      clearTimeout(timerId);
      onPressEnd?.();
      if (!active) return;
      active = false;
      if (!held && !cancelled) onTap?.(downAt);
      e.preventDefault?.();
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTap?.(performance.now()); } });
  }

  /** Press-and-hold repeats (for the nudges and steppers). */
  function repeatable(el, fn) {
    let t1 = null;
    let t2 = null;
    let active = false;
    const stopRep = () => {
      clearTimeout(t1);
      clearInterval(t2);
      t1 = null;
      t2 = null;
      if (!active) return;
      active = false;
      window.removeEventListener('pointerup', stopRep);
      window.removeEventListener('pointercancel', stopRep);
      holding = Math.max(0, holding - 1);
      if (!holding && renderPending) { renderPending = false; renderSheet(); }
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      stopRep();
      active = true;
      holding += 1;
      window.addEventListener('pointerup', stopRep);
      window.addEventListener('pointercancel', stopRep);
      el.setPointerCapture?.(e.pointerId);
      fn();
      t1 = setTimeout(() => { t2 = setInterval(() => (el.isConnected ? fn() : stopRep()), 90); }, 450);
    });
    el.addEventListener('pointerup', stopRep);
    el.addEventListener('pointercancel', stopRep);
    el.addEventListener('lostpointercapture', stopRep);
    el.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press must not open a menu
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    return el;
  }

  // keyboard: space = start/stop, t = tap, arrows = nudge (handy on a laptop or a Bluetooth pedal)
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, select, textarea')) return;
    if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); toggle(); }
    else if (e.key === 't' || e.key === 'T') tapAt(e.timeStamp);
    else if (e.key === 'ArrowUp') setBpm(currentBase() + (e.shiftKey ? 5 : 1));
    else if (e.key === 'ArrowDown') setBpm(currentBase() - (e.shiftKey ? 5 : 1));
    else if (e.key === 'Escape' && openSheet) close();
  });

  window.addEventListener('pagehide', () => { if (scheduler.running) log.update({ ...snap(), force: true }); });

  render();
  requestAnimationFrame(frame);
  refreshWaiting();

  return { state: () => state, start, stop, toggle, setBpm, open, close, tapAt, scheduler };
}
