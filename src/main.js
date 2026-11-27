import { mount } from './metronome/mount.js';

const root = document.getElementById('app');
window.metronome = mount(root);
window.__metronomeReady = true;

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    // Precache what this page loaded, so the next launch works with no signal.
    const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
    const send = () => reg.active?.postMessage({ type: 'cache', urls: [location.href, ...urls] });
    if (reg.active) send();
    else navigator.serviceWorker.ready.then(send);
  }).catch(() => { /* offline copy unavailable; the app still runs */ });
}
