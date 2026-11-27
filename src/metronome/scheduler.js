// scheduler.js: lookahead scheduling on the audio clock (the "two clocks" pattern).
// A worker tick (25 ms) tops up the queue so clicks are always booked ahead of time:
// ~0.2 s ahead while you are looking, ~4 s ahead with the screen off so Android's timer
// throttling can't cause a gap. Any change rewinds the queue to "now" and books again,
// so a tempo nudge or an accent tap is heard at once even with a long queue.
import { createSequencer } from './engine.js';
import { playClick } from './sounds.js';

const AHEAD_VISIBLE = 0.2;
const AHEAD_HIDDEN = 4;
const TICK_MS = 25;

function workerTicker(onTick) {
  // A worker's timer is throttled less than the page's when the screen is off.
  try {
    const src = `let id=null;onmessage=(e)=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = onTick;
    return { start: () => w.postMessage(TICK_MS), stop: () => w.postMessage(0) };
  } catch {
    let id = null;
    return { start: () => { clearInterval(id); id = setInterval(onTick, TICK_MS); }, stop: () => clearInterval(id) };
  }
}

/**
 * opts = {
 *   context(): { ctx, out } (creates/resumes on demand),
 *   plan(): the engine plan (see engine.js),
 *   voiceFor(level, kind): voice id,
 *   onPosition(ev): called once per booked position (for visuals; ev.time is audio time),
 *   onRewind(fromTime): visuals after this time should be dropped,
 * }
 */
export function createScheduler({ context, plan, voiceFor, onPosition = () => {}, onRewind = () => {} }) {
  const seq = createSequencer(plan);
  let queue = []; // [{ snap, ev, nodes }]
  let running = false;
  let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const ticker = workerTicker(fill);

  function ahead() { return hidden ? AHEAD_HIDDEN : AHEAD_VISIBLE; }

  function fill() {
    if (!running) return;
    const { ctx, out } = context();
    const horizon = ctx.currentTime + ahead();
    // Drop finished entries so the queue stays short.
    while (queue.length && queue[0].ev.time + queue[0].ev.duration < ctx.currentTime - 0.5) queue.shift();
    let guard = 0;
    while (seq.nextTime() < horizon && guard < 2000) {
      guard += 1;
      const snap = seq.snapshot();
      const ev = seq.next();
      const nodes = [];
      for (const c of ev.clicks) {
        if (!c.level || c.kind === 'ghost') continue;
        const voice = voiceFor(c.level, c.kind);
        if (voice === 'none') continue;
        try { nodes.push(...playClick(ctx, out, { ...c, voice })); } catch { /* a node failed; keep time */ }
      }
      queue.push({ snap, ev, nodes });
      onPosition(ev);
    }
  }

  function cancelFrom(t) {
    let i = queue.findIndex((q) => q.ev.time >= t);
    if (i < 0) return null;
    const first = queue[i];
    for (; i < queue.length; i += 1) {
      for (const n of queue[i].nodes) {
        try { n.stop(0); } catch { /* not started yet or already done */ }
        try { n.disconnect(); } catch { /* fine */ }
      }
    }
    queue = queue.slice(0, queue.indexOf(first));
    return first;
  }

  /** Book again from just after now, using the current settings. */
  function rewind() {
    if (!running) return;
    const { ctx } = context();
    const cut = ctx.currentTime + 0.03;
    const first = cancelFrom(cut);
    if (first) {
      seq.restore(first.snap);
      onRewind(first.ev.time);
    }
    fill();
  }

  /** Start now (or at `at` on the audio clock). */
  function start(at) {
    const { ctx } = context();
    queue = [];
    seq.reset(Math.max(at ?? 0, ctx.currentTime + 0.06));
    running = true;
    fill();
    ticker.start();
  }

  function stop() {
    if (!running) return;
    running = false;
    ticker.stop();
    const { ctx } = context();
    cancelFrom(ctx.currentTime + 0.005);
    onRewind(ctx.currentTime);
    queue = [];
  }

  /** Tap tempo while playing: make the next beat land one beat after this tap. */
  function realignTo(audioTime) {
    if (!running) return;
    const { ctx } = context();
    const cut = ctx.currentTime + 0.01;
    const first = cancelFrom(cut);
    if (first) seq.restore(first.snap);
    const p = plan();
    const bpm = p.bpmAt(seq.bar(), 0);
    let next = audioTime + 60 / bpm / (p.pattern.pulseScale || 1);
    while (next < cut) next += 60 / bpm;
    seq.realign(next);
    onRewind(cut);
    fill();
  }

  function setHidden(h) {
    const was = hidden;
    hidden = h;
    if (was && !h) rewind(); // back on screen: re-book the long queue with current settings
    else fill();
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => setHidden(document.visibilityState === 'hidden'));
  }

  return {
    start, stop, rewind, realignTo,
    get running() { return running; },
    elapsed: () => seq.elapsed(),
    bar: () => seq.bar(),
  };
}
