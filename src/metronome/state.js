// state.js: settings with defaults, saving, presets, and the effective pattern. Pure apart
// from the injected store.
import { meterById, SEVEN_GROUPINGS } from './rhythm.js';
import { paloById } from './palos.js';
import { clampBpm } from './tempo.js';

export const STATE_KEY = 'metronome.state.v1';
export const PRESETS_KEY = 'metronome.presets.v1';

export const KITS = {
  click: { label: 'Click', strong: 'click', accent: 'click', normal: 'click', sub: 'click' },
  woodblock: { label: 'Woodblock', strong: 'woodblock', accent: 'woodblock', normal: 'woodblock', sub: 'click' },
  rimshot: { label: 'Rimshot', strong: 'rimshot', accent: 'rimshot', normal: 'click', sub: 'click' },
  beep: { label: 'Beep', strong: 'beep', accent: 'beep', normal: 'beep', sub: 'beep' },
  palmas: { label: 'Palmas', strong: 'claras', accent: 'claras', normal: 'sordas', sub: 'sordas' },
  cajon: { label: 'Cajón', strong: 'cajon-bass', accent: 'cajon-slap', normal: 'cajon-slap', sub: 'cajon-slap' },
  flamenco: { label: 'Palmas + cajón', strong: 'claras+bass', accent: 'claras', normal: 'sordas', sub: 'sordas' },
};

export const VOICES = [
  ['click', 'Click'], ['woodblock', 'Woodblock'], ['rimshot', 'Rimshot'], ['beep', 'Beep'],
  ['claras', 'Palmas claras'], ['sordas', 'Palmas sordas'], ['cajon-bass', 'Cajón bass'],
  ['cajon-slap', 'Cajón slap'], ['claras+bass', 'Claras + cajón bass'], ['none', 'Silent'],
];

function kit(id) {
  const { label, ...levels } = KITS[id];
  return { kit: id, ...levels, label };
}

export function defaults() {
  return {
    v: 1,
    theme: 'dark',
    bpm: 100,
    mode: 'meter',
    meter: '4/4',
    palo: 'solea',
    subdivision: 'quarter',
    sevenGrouping: '2+2+3',
    levels: {}, // 'meter:4/4' or 'palo:solea' -> your edited accents
    paloBpm: {}, // last BPM you used for each palo
    meterBpm: null,
    beatLights: true,
    countIn: false,
    flash: true,
    haptics: false,
    wake: true,
    tray: true, // show "Metronome open / playing" in the Android notification bar
    background: true, // keep playing when you switch apps, lock the phone or open the camera
    volume: 0.8,
    latencyMs: 0,
    dotTap: 'tempo', // 'tempo': tap = tap tempo, hold = start/stop. 'startstop': tap = start/stop.
    startOnTaps: false,
    sounds: { meter: kit('woodblock'), compas: kit('flamenco') },
    timer: { mode: 'up', minutes: 10, chime: true, autoStop: true, repeat: false, overtime: false, followClick: false },
    speed: { on: false, start: 80, target: 120, step: 4, every: 4, unit: 'bars', atTarget: 'hold' },
    gap: { on: false, play: 2, mute: 2 },
    dropPct: 0,
    preset: '',
  };
}

/** Merge saved settings over defaults, one level deep, so new settings get their defaults. */
export function merge(saved) {
  const d = defaults();
  if (!saved || typeof saved !== 'object') return d;
  const out = { ...d, ...saved };
  for (const k of ['timer', 'speed', 'gap', 'levels', 'paloBpm']) out[k] = { ...d[k], ...(saved[k] || {}) };
  out.sounds = { meter: { ...d.sounds.meter, ...(saved.sounds?.meter || {}) }, compas: { ...d.sounds.compas, ...(saved.sounds?.compas || {}) } };
  out.bpm = clampBpm(out.bpm);
  return out;
}

export function load(store = globalThis.localStorage) {
  try { return merge(JSON.parse(store?.getItem(STATE_KEY) || 'null')); } catch { return defaults(); }
}

export function save(state, store = globalThis.localStorage) {
  try { store?.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* full: settings last this run */ }
}

/** Which accent map the current mode edits. */
export function levelsKey(s) {
  if (s.mode === 'compas') return `palo:${s.palo}`;
  if (s.meter === '7/8') return `meter:7/8:${s.sevenGrouping}`;
  return `meter:${s.meter}`;
}

/** The pattern the engine plays: the preset plus your edited accents. */
export function effectivePattern(s) {
  const base = s.mode === 'compas' ? paloById(s.palo) : meterById(s.meter);
  let levels = base.levels;
  if (s.mode !== 'compas' && s.meter === '7/8') levels = SEVEN_GROUPINGS[s.sevenGrouping] || levels;
  const edited = s.levels[levelsKey(s)];
  if (Array.isArray(edited) && edited.length === base.counts) levels = edited;
  return { ...base, levels: [...levels] };
}

export function isEdited(s) {
  return Array.isArray(s.levels[levelsKey(s)]);
}

/** Count-in length: one bar in a meter (4 clicks for plain), 4 counts in a compás. */
export function countInLength(s, pattern) {
  if (!s.countIn) return 0;
  if (pattern.kind === 'compas') return 4 * (pattern.pulseScale || 1);
  return pattern.counts;
}

// ---- presets ---------------------------------------------------------------

const PRESET_FIELDS = ['bpm', 'mode', 'meter', 'palo', 'subdivision', 'sevenGrouping', 'countIn', 'dropPct'];

export function presetFrom(s, name) {
  const p = { name: String(name).trim().slice(0, 60), savedAt: new Date().toISOString() };
  for (const f of PRESET_FIELDS) p[f] = s[f];
  p.levels = isEdited(s) ? [...s.levels[levelsKey(s)]] : null;
  p.sounds = { ...s.sounds[s.mode === 'compas' ? 'compas' : 'meter'] };
  p.timer = { mode: s.timer.mode, minutes: s.timer.minutes, repeat: !!s.timer.repeat, overtime: !!s.timer.overtime };
  p.speed = { ...s.speed };
  p.gap = { ...s.gap };
  return p;
}

export function applyPreset(s, p) {
  const out = { ...s };
  for (const f of PRESET_FIELDS) if (p[f] !== undefined) out[f] = p[f];
  out.bpm = clampBpm(out.bpm);
  out.levels = { ...s.levels };
  const key = levelsKey(out);
  if (Array.isArray(p.levels)) out.levels[key] = [...p.levels];
  else delete out.levels[key];
  out.sounds = { ...s.sounds, [out.mode === 'compas' ? 'compas' : 'meter']: { ...p.sounds } };
  out.timer = { ...s.timer, ...(p.timer || {}) };
  out.speed = { ...s.speed, ...(p.speed || {}) };
  out.gap = { ...s.gap, ...(p.gap || {}) };
  out.preset = p.name;
  return out;
}

export function loadPresets(store = globalThis.localStorage) {
  try { const v = JSON.parse(store?.getItem(PRESETS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

export function savePresets(list, store = globalThis.localStorage) {
  try { store?.setItem(PRESETS_KEY, JSON.stringify(list)); } catch { /* full */ }
}

/** Add or replace by name (names are case-insensitive). */
export function upsertPreset(list, preset) {
  const key = preset.name.toLowerCase();
  const rest = list.filter((p) => p.name.toLowerCase() !== key);
  return [...rest, preset].sort((a, b) => a.name.localeCompare(b.name));
}

/** A few ready-made presets so the list isn't empty on day one. */
export function starterPresets() {
  const s = defaults();
  const mk = (name, patch) => presetFrom({ ...s, ...patch }, name);
  return [
    mk('Soleá 100', { mode: 'compas', palo: 'solea', bpm: 100 }),
    mk('Bulerías 200', { mode: 'compas', palo: 'bulerias', bpm: 200 }),
    mk('Alegrías 150', { mode: 'compas', palo: 'alegrias', bpm: 150 }),
    mk('Seguiriya 140', { mode: 'compas', palo: 'seguiriya', bpm: 140 }),
    mk('Tangos 110', { mode: 'compas', palo: 'tangos', bpm: 110 }),
    mk('Picado ramp 80→120', { mode: 'meter', meter: '4/4', subdivision: 'sixteenth', bpm: 80, speed: { on: true, start: 80, target: 120, step: 4, every: 4, unit: 'bars', atTarget: 'hold' } }),
  ];
}
