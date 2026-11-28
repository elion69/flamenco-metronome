// background.js: keep the click going when you switch apps, lock the phone or open the camera.
//
// Android treats a page that is playing a media file as "playing music": it gets a media
// notification with a pause button and is not put to sleep in the background. So while the
// click runs we loop a 6-second silent sound in an <audio> element and tell Android
// what is playing. The clicks themselves still come from Web Audio, booked ahead on the audio
// clock (see scheduler.js). Like any music app, this can pause other music that is playing.

const SECONDS = 6; // Android shows a media notification only for media of 5 seconds or more
const RATE = 8000;

/** A mono 16-bit WAV of digital silence. Android still treats the looping file as media that is
 * playing (notification, no background sleep). Any signal at all, even a 1-step dither, came out
 * of Lorn's S24 Ultra speaker as a steady hiss (sound test 9, 11-27-26), so this stays all zeros. */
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
  // the samples stay 0: an ArrayBuffer starts zero-filled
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
