// background.js: keep the click going when you switch apps, lock the phone or open the camera.
//
// Android treats a page that is playing a media file as "playing music": it gets a media
// notification with a pause button and is not put to sleep in the background. So while the
// click runs we loop a 6-second, nearly silent sound in an <audio> element and tell Android
// what is playing. The clicks themselves still come from Web Audio, booked ahead on the audio
// clock (see scheduler.js). Like any music app, this can pause other music that is playing.

const SECONDS = 6; // Android shows a media notification only for media of 5 seconds or more
const RATE = 8000;

/** A mono 16-bit WAV of the quietest possible non-silent signal (a 1-step dither, about -90 dB):
 * inaudible even on a boosted phone speaker, but real audio, so Android still counts it as playing. */
export function quietWav(seconds = SECONDS, rate = RATE) {
  const n = Math.round(seconds * rate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  let seed = 12345;
  for (let i = 0; i < n; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    v.setInt16(44 + i * 2, (seed & 0x10000) ? 1 : -1, true);
  }
  return buf;
}

/**
 * opts = { onPlay(), onPause() }: what the notification's play and pause buttons do.
 * start(meta) / update(meta) take { title, artist }.
 */
export function createBackgroundPlayer({ onPlay = () => {}, onPause = () => {} } = {}) {
  let el = null;
  let want = false;
  let lastMeta = '';
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : null;

  function element() {
    if (el) return el;
    try {
      const url = URL.createObjectURL(new Blob([quietWav()], { type: 'audio/wav' }));
      el = new Audio(url);
      el.loop = true;
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
    } catch {
      el = null;
    }
    return el;
  }

  function play() {
    const a = element();
    if (!a) return;
    try {
      const p = a.play();
      p?.catch?.(() => {});
    } catch { /* not allowed right now; the next start tries again */ }
  }

  function setMeta(meta) {
    if (!ms || typeof MediaMetadata === 'undefined' || !meta) return;
    const key = `${meta.title}|${meta.artist}`;
    if (key === lastMeta) return;
    lastMeta = key;
    try {
      ms.metadata = new MediaMetadata({
        title: meta.title,
        artist: meta.artist,
        album: 'Metronome',
        artwork: [
          { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    } catch { /* metadata is a nicety */ }
  }

  if (ms) {
    for (const [action, fn] of [['play', () => onPlay()], ['pause', () => onPause()], ['stop', () => onPause()]]) {
      try { ms.setActionHandler(action, fn); } catch { /* action not supported */ }
    }
  }

  // Back from the camera or another app: if Android paused our sound, pick it up again.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && want && el?.paused) play();
    });
  }

  return {
    start(meta) {
      want = true;
      setMeta(meta);
      play();
      try { if (ms) ms.playbackState = 'playing'; } catch { /* fine */ }
    },
    update(meta) { if (want) setMeta(meta); },
    stop() {
      want = false;
      try { el?.pause(); } catch { /* fine */ }
      try { if (ms) ms.playbackState = 'paused'; } catch { /* fine */ }
    },
    get on() { return want; },
  };
}
