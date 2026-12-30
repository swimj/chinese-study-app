import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { journal } from './setup/journal.mjs';
import { availablePort, launchServer } from './setup/server.mjs';

test('the journal starts even if another listener takes the chosen port', async t => {
  const other = createServer().listen(0, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  let choices = 0;
  const app = await journal(t, {}, undefined, {
    choosePort: () => ++choices === 1 ? other.address().port : availablePort(),
  });
  assert.equal(choices, 2);
  assert.deepEqual((await app.state()).history.entries, []);
});

test('a different startup failure stops the scenario immediately', async () => {
  let launches = 0;
  await assert.rejects(launchServer(() => {
    launches++;
    return spawn(process.execPath, ['-e', 'process.exit(1)']);
  }), /Server exited before listening \(1\)/);
  assert.equal(launches, 1);
});
