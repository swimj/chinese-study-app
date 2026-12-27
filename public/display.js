import { journalRequest } from './session.js';
// A projected card can sit in a hidden room indefinitely. Report committed
// content only after a frame on screen, using the stored IDs, never its text.
const sent = new Set();
const watched = new WeakMap();
const visible = new Set();
let observer;
let frame;

function confirmVisible() {
  frame = undefined;
  const batch = [];
  for (const el of visible) {
    const display = watched.get(el);
    if (!el.isConnected || !display) {
      observer.unobserve(el);
      visible.delete(el);
      continue;
    }
    if (document.hidden || el.closest('[inert]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    // A truncated Home preview can omit the actual teaching point.
    if (el.closest('#tutor-preview') && el.scrollHeight > el.clientHeight + 1) continue;
    const key = JSON.stringify(display);
    observer.unobserve(el);
    visible.delete(el);
    if (sent.has(key)) continue;
    sent.add(key);
    batch.push(display);
  }
  while (batch.length) report(batch.splice(0, 100));
}

async function report(displays) {
  try {
    const response = await journalRequest('/api/display', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(displays), keepalive: true,
    });
    if (response.ok) return;
  } catch { /* Another display can supply the missing receipt. */ }
  for (const display of displays) sent.delete(JSON.stringify(display));
}

function schedule() {
  if (!document.hidden && !frame) frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(confirmVisible);
  });
}

export function trackDisplay(el, display) {
  if (!el || !display.id || typeof IntersectionObserver === 'undefined') return el;
  if (!observer) {
    observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
        if (!target.isConnected) observer.unobserve(target);
      }
      schedule();
    });
    document.addEventListener('visibilitychange', schedule);
  }
  // The Home preview reuses one span as replies leave its queue.
  observer.unobserve(el);
  visible.delete(el);
  watched.set(el, display);
  if (!sent.has(JSON.stringify(display))) observer.observe(el);
  return el;
}
