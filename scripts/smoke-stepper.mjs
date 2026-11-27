// Stepper and background-play check: holds the timer +/- in jsdom and drives the media-session buttons.
// Run like scripts/smoke-dom.mjs: from a folder with jsdom installed, node smoke-stepper.mjs <appdir>.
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

// fake media element + media session, to see the background player work
const plays = [];
class FakeAudio { constructor(src) { this.src = src; this.paused = true; this.loop = false; } setAttribute() {} play() { this.paused = false; plays.push('play'); return Promise.resolve(); } pause() { this.paused = true; plays.push('pause'); } }
globalThis.Audio = FakeAudio;
const handlers = {};
const session = { metadata: null, playbackState: 'none', setActionHandler: (a, fn) => { handlers[a] = fn; } };
Object.defineProperty(window.navigator, 'mediaSession', { value: session, configurable: true });
globalThis.MediaMetadata = class { constructor(o) { Object.assign(this, o); } };

const { mount } = await import(pathToFileURL(`${appDir}/src/metronome/mount.js`).href);
const app = mount(document.getElementById('app'));
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const findBtn = (sel, text) => $$(sel).find((b) => b.textContent === text);

// ---- the minutes stepper: hold +, let go, and it must stop and settle
app.open('timer'); await wait(5);
findBtn('.sheet .seg button', 'Countdown').click(); await wait(5);
findBtn('.sheet .opt', '5 min').click(); await wait(5);
const customRow = () => $$('.sheet .row-stepper').find((r) => r.textContent.includes('Custom'));
const plus = () => customRow().querySelectorAll('.step')[1];
const shown = () => Number(customRow().querySelector('input').value);
const seen = [];
plus().dispatchEvent(new window.MouseEvent('pointerdown', { button: 0, bubbles: true }));
for (let i = 0; i < 20; i += 1) { await wait(50); seen.push(shown()); }
window.dispatchEvent(new window.MouseEvent('pointerup', { button: 0 }));
await wait(20);
const afterRelease = app.state().timer.minutes;
await wait(600);
const later = app.state().timer.minutes;
console.log('while held', seen.join(','), '| after release', afterRelease, '| 600ms later', later, '| shown', shown());
assert.equal(later, afterRelease, 'stops counting after release');
assert.ok(afterRelease >= 9, `held + counted up (${afterRelease})`);
for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i] >= seen[i - 1], `never jumps back (${seen.join(',')})`);
assert.equal(shown(), afterRelease, 'number on screen matches the setting');
assert.equal($('.clock-time').textContent, `${afterRelease}:00`, 'clock shows the new block');
// minus taps
for (let i = 0; i < 3; i += 1) {
  const minus = customRow().querySelectorAll('.step')[0];
  minus.dispatchEvent(new window.MouseEvent('pointerdown', { button: 0 }));
  minus.dispatchEvent(new window.MouseEvent('pointerup', { button: 0 }));
  await wait(5);
}
assert.equal(app.state().timer.minutes, afterRelease - 3, 'three minus taps');
// typed value
const inp = customRow().querySelector('input'); inp.value = '7'; inp.dispatchEvent(new window.Event('change')); await wait(5);
assert.equal(app.state().timer.minutes, 7);
assert.equal($('.clock-time').textContent, '7:00');
app.close(); await wait(250);

// ---- background player follows start/stop, and the notification buttons work
app.start(); await wait(30);
assert.ok(plays.includes('play'), 'background sound plays on start');
assert.equal(session.playbackState, 'playing');
assert.ok(session.metadata && /BPM/.test(session.metadata.title), `metadata ${session.metadata?.title}`);
console.log('notification shows:', session.metadata.title, '·', session.metadata.artist);
handlers.pause(); await wait(10);
assert.ok(!app.scheduler.running, 'notification pause stops the click');
assert.equal(session.playbackState, 'paused');
handlers.play(); await wait(10);
assert.ok(app.scheduler.running, 'notification play starts it again');
// setting off while running
app.open('settings'); await wait(5);
$$('.sheet .row-toggle').find((r) => r.textContent.includes('Keep playing when you leave')).querySelector('.switch').click();
await wait(5);
assert.equal(app.state().background, false);
assert.equal(plays.at(-1), 'pause', 'turning it off pauses the background sound');
app.close(); app.stop(); await wait(10);
const n = plays.length; app.start(); await wait(10);
assert.equal(plays.length, n, 'with the setting off, start plays no background sound');
app.stop();

if (errors.length) { console.error('ERRORS', errors); process.exit(1); }
console.log('STEPPER + BACKGROUND OK');
process.exit(0);
