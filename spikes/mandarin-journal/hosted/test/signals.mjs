import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const holds = [];
export const dispatches = [];

export function observe(child) {
  child.on('message', event => {
    assert.notEqual(event.name, 'unexpected outbound connection');
    if (event.name.endsWith('.dispatch')) dispatches.push(event);
    const index = holds.findIndex(h => h.name === event.name && h.owner === event.learnerId);
    const release = () => child.send(event.id);
    if (index < 0) return release();
    const [hold] = holds.splice(index, 1);
    clearTimeout(hold.timeout);
    hold.resolve({ child, release, event });
  });
}

// Arm before starting the request. Only the next matching event is held.
export function hold(name, owner) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const timeout = setTimeout(() => reject(new Error('No signal for ' + name)), 20000);
  holds.push({ name, owner, resolve, timeout });
  return promise;
}

export async function until(description, check) {
  const deadline = Date.now() + 20000;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for ' + description);
}
