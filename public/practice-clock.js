import { journalRequest } from './session.js';
export const IDLE_MS = 2 * 60_000;
const CHECKPOINT_MS = 5_000;

// Re-send the growing interval until a pause. The server merges overlaps,
// so losing a checkpoint doesn't lose the preceding part of the visit.
export function practiceClock(save) {
  let run;
  let lastSent;
  function report(now) {
    if (!run) return;
    const endMs = Math.min(now, run.lastActivity + IDLE_MS);
    if (endMs > run.startMs) return { sessionId: run.sessionId, startMs: run.startMs, endMs };
  }
  function flush(now) {
    const interval = report(now);
    if (interval && interval.endMs !== lastSent) {
      lastSent = interval.endMs;
      save(interval);
    }
  }
  function show(sessionId, now) {
    if (sessionId === run?.sessionId) return;
    flush(now);
    lastSent = undefined;
    run = sessionId ? { sessionId, startMs: now, lastActivity: now } : undefined;
  }
  function activity(now) {
    if (!run) return;
    if (now > run.lastActivity + IDLE_MS) {
      flush(now);
      run.startMs = now;
    }
    run.lastActivity = now;
  }
  return { show, activity, flush, report };
}

export function trackPractice() {
  const clock = practiceClock(interval => {
    void journalRequest('/api/practice/time', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(interval),
    }).catch(() => {}); // The next checkpoint or action includes the same interval.
  });
  let offset = 0;
  const now = () => Date.now() + offset;
  let sessionId;
  let timer;
  function pause() {
    clock.show(undefined, now());
    clearInterval(timer);
    timer = undefined;
  }
  function sync() {
    if (!sessionId || document.visibilityState !== 'visible' || !document.hasFocus()) return pause();
    clock.show(sessionId, now());
    timer ??= setInterval(() => clock.flush(now()), CHECKPOINT_MS);
  }
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('blur', pause);
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', sync);
  // Capture activity throughout the room, including inside the Tutor.
  for (const event of ['keydown', 'input', 'pointerdown', 'mousemove', 'click', 'scroll', 'wheel', 'touchstart'])
    document.addEventListener(event, () => clock.activity(now()), { capture: true, passive: true });
  return {
    align(serverTime, receivedAt) {
      if (serverTime) offset = Number(serverTime) - receivedAt;
    },
    show(id) {
      sessionId = id;
      sync();
    },
    report: () => clock.report(now()),
  };
}
