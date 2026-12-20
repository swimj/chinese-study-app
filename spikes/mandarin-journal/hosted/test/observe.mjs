// Loaded by the parent test process only, never shipped. The only permitted
// outbound Node connection is the disposable PostgreSQL Unix socket.
import { channel } from 'node:diagnostics_channel';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const address = Array.isArray(args[0]) ? args[0][0] : args[0];
  if ((address?.path ?? address) !== process.env.JOURNAL_SOCKET + '/.s.PGSQL.5432') {
    process.send({ name: 'unexpected outbound connection' });
    throw new Error('Unexpected outbound connection');
  }
  return connect.apply(this, args);
};
const { Pool } = createRequire(process.cwd() + '/package.json')('pg');
const checkout = Pool.prototype.connect;
Pool.prototype.connect = function (...args) {
  this.options.max = 1;
  return checkout.apply(this, args);
};

let sequence = 0;
const pending = new Map();
process.on('message', id => {
  pending.get(id)();
  pending.delete(id);
});
process.channel.unref();
channel('journal.stage').subscribe(({ name, learnerId, input, waitUntil }) => {
  const id = ++sequence;
  if (input?.jpeg) input = { note: input.note, digest: createHash('sha256').update(input.jpeg).digest('hex') };
  waitUntil(new Promise(resolve => pending.set(id, resolve)));
  process.send({ name, learnerId, input, id });
});
