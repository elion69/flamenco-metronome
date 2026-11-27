import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quietWav } from '../src/metronome/background.js';

test('the background sound is a 6-second mono 16-bit WAV, long enough for a media notification', () => {
  const buf = quietWav();
  const v = new DataView(buf);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  assert.equal(tag(0), 'RIFF');
  assert.equal(tag(8), 'WAVE');
  assert.equal(v.getUint16(22, true), 1, 'mono');
  assert.equal(v.getUint16(34, true), 16, '16-bit');
  const rate = v.getUint32(24, true);
  const seconds = v.getUint32(40, true) / 2 / rate;
  assert.ok(seconds >= 5, `${seconds} s`);
});

test('the background sound is nearly silent', () => {
  const v = new DataView(quietWav());
  let peak = 0;
  for (let o = 44; o < v.byteLength; o += 2) peak = Math.max(peak, Math.abs(v.getInt16(o, true)));
  assert.ok(peak > 0, 'not digital silence');
  assert.ok(peak <= 32, `peak ${peak} of 32767`);
});
