import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { constants } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

export async function availablePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

// The local server needs a nonzero port and hosted web needs its origin at
// startup. Another process can bind between our probe and the child's listen.
// Only the child's own listening message establishes that our server is ready.
export async function launchServer(start, { needsPort = true, choosePort = availablePort } = {}) {
  for (let attempt = 1; ; attempt++) {
    const port = needsPort ? await choosePort() : undefined;
    const child = start(port);
    child.closed = once(child, 'close');
    try {
      await signal(child, 'listening');
      return child;
    } catch (error) {
      child.kill('SIGKILL');
      const [code] = await child.closed;
      if (!needsPort || code !== constants.errno.EADDRINUSE) throw error;
      if (attempt === 2) assert.fail('EADDRINUSE on second scenario port ' + port);
    }
  }
}

export async function signal(child, type) {
  const controller = new AbortController();
  const received = new Promise(resolve => {
    function onMessage(message) {
      if (message.type === type) resolve();
    }
    child.on('message', onMessage);
    controller.signal.onabort = () => child.off('message', onMessage);
  });
  try {
    await Promise.race([received,
      child.closed.then(([code, reason]) => assert.fail('Server exited before ' + type + ' (' + (reason ?? code) + ')')),
      delay(15_000, null, { signal: controller.signal }).then(() => assert.fail('No ' + type + ' signal'))]);
  } finally {
    controller.abort();
  }
}
