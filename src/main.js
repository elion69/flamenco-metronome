import { mount } from './metronome/mount.js';

const root = document.getElementById('app');

// Turn with the phone. The installed app was set to portrait only; this unlocks it right away,
// before Android picks up the new manifest.
window.__rotation = 'not tried';
try {
  const p = screen.orientation?.lock?.('any');
  if (p) p.then(() => { window.__rotation = 'unlocked'; }, (e) => { window.__rotation = `refused (${e && e.name})`; });
  else window.__rotation = 'not supported';
} catch (e) { window.__rotation = `error (${e && e.name})`; }
window.metronome = mount(root);
window.__metronomeReady = true;

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // When an update takes over, reload once so the new version runs now, not on the open after next.
  // Never in the middle of playing: then it waits until the click is stopped.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  const reloadWhenStopped = () => {
    if (reloading) return;
    if (window.metronome?.scheduler?.running) { setTimeout(reloadWhenStopped, 2000); return; }
    reloading = true;
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reloadWhenStopped(); });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.update?.().catch(() => {});
    // Coming back to the app (from recents or another app) also checks for an update, so a new
    // version arrives without having to swipe the app away first.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update?.().catch(() => {}); });
    // Precache what this page loaded, so the next launch works with no signal.
    const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
    const send = () => reg.active?.postMessage({ type: 'cache', urls: [location.href, ...urls] });
    if (reg.active) send();
    else navigator.serviceWorker.ready.then(send);
  }).catch(() => { /* offline copy unavailable; the app still runs */ });
}
