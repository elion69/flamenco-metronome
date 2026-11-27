// Draws the app icons as PNGs with no dependencies (zlib + a tiny PNG writer).
// Black square, grey track, 12 compás dots (cyan accents on 3, 6, 8, 10 and pink 12), pink centre dot.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#000000'), TRACK = hex('#2a2a2a'), CYAN = hex('#3cdbff'), PINK = hex('#ff2b73'), GREY = hex('#5a5a5a');

function draw(size, { pad }) {
  // pad: fraction of the icon kept clear around the art (maskable icons need ~10%+).
  const px = Buffer.alloc(size * size * 4);
  const SS = 4;
  const c = size / 2;
  const scale = (size / 2) * (1 - pad);
  const ringR = 0.74 * scale, ringW = 0.13 * scale, dotR = 0.105 * scale, faceR = 0.42 * scale;
  const accents = new Set([3, 6, 8, 10]);
  const dots = Array.from({ length: 12 }, (_, i) => {
    const count = i === 0 ? 12 : i;
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    return { x: c + ringR * Math.cos(a), y: c + ringR * Math.sin(a), col: count === 12 ? PINK : accents.has(count) ? CYAN : GREY, r: count === 12 || accents.has(count) ? dotR * 1.15 : dotR * 0.85 };
  });
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const fx = x + (sx + 0.5) / SS, fy = y + (sy + 0.5) / SS;
          const d = Math.hypot(fx - c, fy - c);
          let col = BG;
          if (Math.abs(d - ringR) < ringW / 2) col = TRACK;
          for (const p of dots) if (Math.hypot(fx - p.x, fy - p.y) < p.r) col = p.col;
          if (d < faceR) col = PINK;
          acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2];
        }
      }
      const i = (y * size + x) * 4;
      px[i] = acc[0] / (SS * SS); px[i + 1] = acc[1] / (SS * SS); px[i + 2] = acc[2] / (SS * SS); px[i + 3] = 255;
    }
  }
  return png(size, px);
}

mkdirSync(new URL('../icons/', import.meta.url), { recursive: true });
writeFileSync(new URL('../icons/icon-192.png', import.meta.url), draw(192, { pad: 0.06 }));
writeFileSync(new URL('../icons/icon-512.png', import.meta.url), draw(512, { pad: 0.06 }));
writeFileSync(new URL('../icons/icon-maskable-512.png', import.meta.url), draw(512, { pad: 0.2 }));
console.log('icons written');
