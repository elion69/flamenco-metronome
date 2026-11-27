// DOM smoke test: mounts the real app in jsdom with a fake AudioContext and drives every screen.
// Needs jsdom (not a dependency of the app). Run from a folder with jsdom installed:
//   node smoke-dom.mjs /path/to/metronome
import { JSDOM } from 'jsdom';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const appDir = process.argv[2];
const dom = new JSDOM('<!doctype html><html data-theme="dark"><head><meta name="theme-color" content="#000"></head><body><main id="app"></main></body></html>', { url: 'https://example.test/metronome/', pretendToBeVisual: true });
const { window } = dom;
for (const k of ['window', 'document', 'navigator', 'localStorage', 'location', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle']) {
  try { globalThis[k] = window[k]; } catch { Object.defineProperty(globalThis, k, { value: window[k], configurable: true }); }
}
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 16);
window.requestAnimationFrame = globalThis.requestAnimationFrame;

// fake Web Audio
let audioNow = 0;
let started = 0;
class Param { setValueAtTime() { return this; } exponentialRampToValueAtTime() { return this; } setTargetAtTime() { return this; } set value(v) { this.v = v; } get value() { return this.v; } }
class NodeF { constructor() { this.gain = new Param(); this.frequency = new Param(); this.Q = new Param(); this.threshold = new Param(); this.knee = new Param(); this.ratio = new Param(); this.attack = new Param(); this.release = new Param(); } connect(n) { return n; } disconnect() {} start() { started += 1; } stop() {} }
class FakeCtx {
  constructor() { this.state = 'running'; this.sampleRate = 48000; this.destination = new NodeF(); this.outputLatency = 0.02; }
  get currentTime() { return audioNow; }
  resume() { return Promise.resolve(); }
  addEventListener() {}
  createGain() { return new NodeF(); }
  createOscillator() { return new NodeF(); }
  createBufferSource() { return new NodeF(); }
  createBiquadFilter() { return new NodeF(); }
  createDynamicsCompressor() { return new NodeF(); }
  createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
}
window.AudioContext = FakeCtx;
globalThis.AudioContext = FakeCtx;
const vibes = [];
window.navigator.vibrate = (p) => { vibes.push(p); return true; };

const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
process.on('uncaughtException', (e) => { console.error('UNCAUGHT', (e && e.stack) || e); process.exit(2); });
process.on('unhandledRejection', (e) => { console.error('REJECTION', (e && e.stack) || e); process.exit(3); });

const { mount } = await import(pathToFileURL(`${appDir}/src/metronome/mount.js`).href);
const root = document.getElementById('app');
const app = mount(root);
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const findBtn = (sel, text) => $$(sel).find((b) => b.textContent === text);

// first screen
assert.equal($('.face-bpm').textContent, '100');
assert.equal($('.face-mark').textContent, 'Andante');
assert.equal($$('.pos').length, 4, '4/4 shows 4 beats');
assert.equal($('.chip-v').textContent, '4/4');

// nudges
$$('.nudge')[3].dispatchEvent(new window.MouseEvent('pointerdown', { button: 0 }));
$$('.nudge')[3].dispatchEvent(new window.MouseEvent('pointerup', { button: 0 }));
assert.equal($('.face-bpm').textContent, '105', '+5 nudge');
const input = $('.bpm-input');
input.value = '72';
input.dispatchEvent(new window.Event('change'));
assert.equal($('.face-mark').textContent, 'Adagietto');

// start, let the scheduler book clicks, move the audio clock and see the ring light up
$('.play').click();
await wait(60);
assert.ok(app.scheduler.running, 'running after play');
assert.ok(started > 0, 'clicks were booked');
assert.ok($('.face').classList.contains('is-running'));
for (let i = 0; i < 20; i += 1) { audioNow += 0.1; await wait(30); }
assert.equal($$('.pos.is-now').length, 1, 'one beat lit');
// accent tap while running
$$('.pos')[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
assert.ok($$('.pos')[1].classList.contains('lvl-2'), 'beat 2 now accented');

// compás mode, bulerías
$('.mode-btn').click();
assert.equal($$('.pos').length, 12, 'compás ring has 12');
app.open('rhythm');
await wait(10);
findBtn('.opt', 'Bulerías').click();
assert.equal($('.face-bpm').textContent, '220');
assert.equal(app.state().palo, 'bulerias');
for (let i = 0; i < 20; i += 1) { audioNow += 0.1; await wait(25); }

// every sheet opens and its switches and segments work without errors
for (const id of ['rhythm', 'sound', 'timer', 'trainer', 'presets', 'log', 'settings']) {
  app.open(id);
  await wait(5);
  assert.ok($('.sheet-title'), `${id} sheet`);
  for (const b of $$('.sheet .switch, .sheet .seg button').slice(0, 12)) { b.click(); await wait(1); }
  app.close();
  await wait(5);
}
// back to a known state
app.open('settings'); await wait(5);
findBtn('.sheet .seg button', 'Tap tempo, hold to start').click();
app.close();

// subdivisions all play
app.open('rhythm');
await wait(5);
if (app.state().mode !== 'compas') findBtn('.sheet .seg button', 'Compás').click();
for (const label of ['Eighths', 'Triplets', 'Sixteenths', 'Dotted eighth', 'Offbeat only', 'Backbeat', 'Shuffle', 'Quarter']) {
  const b = findBtn('.opt', label);
  assert.ok(b, label);
  b.click();
  audioNow += 0.3; await wait(30);
}
app.close();

// the switch sweep above turned the beat lights off; turn them back on
if (!app.state().beatLights) {
  app.open('rhythm'); await wait(5);
  const lightsRow = $$('.sheet .row-toggle').find((row) => row.textContent.includes('Beat lights'));
  lightsRow.querySelector('.switch').click();
  app.close();
}
assert.ok(app.state().beatLights);

// presets: load a starter
app.open('presets');
await wait(5);
$$('.preset-main').find((x) => x.textContent.includes('Seguiriya')).click();
assert.equal(app.state().palo, 'seguiriya');
assert.equal($$('.beat-label').length, 5, 'seguiriya shows beats 1-5');

// trainers on
app.open('trainer');
await wait(5);
if (!app.state().speed.on) $$('.sheet .switch')[0].click();
await wait(5);
assert.ok(app.state().speed.on, 'speed trainer on');
app.close();
if (!app.scheduler.running) app.start();
for (let i = 0; i < 30; i += 1) { audioNow += 0.2; await wait(20); }

// tap tempo while stopped
app.stop();
assert.ok(!app.scheduler.running);
for (let i = 0; i < 4; i += 1) app.tapAt(1000 + i * 500);
const st = app.state();
assert.equal(st.speed.on ? st.speed.start : st.bpm, 120, 'tap tempo 120');

// practice timer: 5 min countdown
app.open('timer');
await wait(5);
findBtn('.sheet .seg button', 'Countdown').click();
await wait(5);
findBtn('.sheet .opt', '5 min').click();
app.close();
await wait(300);
assert.equal($('.clock-time').textContent, '5:00');

// run the 5 minute block out: chime, auto-stop, then log the session
const realNow = Date.now;
let offset = 0;
Date.now = () => realNow() + offset;
app.start();
await wait(50);
assert.ok(app.scheduler.running);
offset += 5 * 60_000 + 2000;
const before = started;
await wait(400);
assert.ok(!app.scheduler.running, 'auto-stopped at the end of the block');
assert.ok(started > before, 'chime played');
assert.ok($('.clock').classList.contains('is-done'));
app.open('log');
await wait(20);
findBtn('.sheet .pill', 'End session now').click();
await wait(20);
const hist = JSON.parse(window.localStorage.getItem('metronome.history.v1') || '[]');
assert.equal(hist.length, 1, 'one practice session logged');
assert.equal(hist[0].app, 'metronome');
assert.ok(hist[0].active_s >= 300, `active ${hist[0].active_s}`);
console.log('logged', JSON.stringify(hist[0]));
app.close();
Date.now = realNow;

// light theme
app.open('settings');
await wait(5);
findBtn('.sheet .seg button', 'Light').click();
assert.equal(document.documentElement.dataset.theme, 'light');
app.close();

// keyboard
document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp' }));
await wait(300);
console.log('vibrations', vibes.length, 'nodes started', started);
console.log('localStorage keys', Object.keys(window.localStorage));
if (errors.length) { console.error('ERRORS', errors); process.exit(1); }
console.log('SMOKE OK');
process.exit(0);
