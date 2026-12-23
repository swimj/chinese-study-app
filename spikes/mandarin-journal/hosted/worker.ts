import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { createApplication, handle, RequestError, type JournalReply } from '../application.ts';
import type { LanguageRelease } from '../reader-language-release.ts';
import type { Projection } from '../journal-storage.ts';
import { AccessDenied, bind, queue, type WorkerScope } from './storage/transaction.ts';
import { detach, hydrate } from './storage/records.ts';

type Request = {
  id: string; method: string; path: string; headers: Record<string,string>; payload: Buffer;
};
type Reply = {
  status: number; headers: Record<string, string | number>; bytes: Buffer;
};
type Account = { operator: boolean; synthetic: boolean; initialized: boolean; time_zone: string; waiting: boolean };

// The SDK, shadow grader and reader share this outbound boundary. Publish
// the work leading to a provider call (e.g. a promised save or pending grade)
// first. A provider may have to answer again after a crash. The journal's
// receipts decide which answers can take effect.
const owner = new AsyncLocalStorage<() => Promise<void>>();
export function checkpointProviderCalls() {
  const send = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const checkpoint = owner.getStore();
    if (!checkpoint) throw new Error('No journal owns this provider request');
    await checkpoint();
    return send(url, init);
  };
}

async function dispatch(app: ReturnType<typeof createApplication>, request: Request, draft: (text: string) => void) {
  const result: Reply = { status: 200, headers: {}, bytes: Buffer.alloc(0) };
  const reply: JournalReply = {
    headersSent: false,
    setHeader(name, value) { result.headers[name] = value; },
    writeHead(status, headers) {
      result.status = status;
      Object.assign(result.headers, headers);
      this.headersSent = true;
    },
    flushHeaders() {},
    async json(status, value) {
      result.status = status;
      result.headers['Content-Type'] = 'application/json; charset=utf-8';
      result.bytes = Buffer.from(JSON.stringify(value));
    },
    end(value) { if (value) result.bytes = Buffer.from(value); },
    line(event) {
      const line = JSON.stringify(event) + '\n';
      if ('type' in event && event.type === 'delta') draft(line);
      else result.bytes = Buffer.from(line);
    },
  };
  await handle(app, {
    method: request.method, url: request.path, headers: request.headers, requestStarted: performance.now(),
    async read(limit, message) {
      if (request.payload.length > limit) throw new RequestError(413, message);
      return request.payload;
    },
  }, reply);
  return result;
}

// A single connected PostgreSQL session holds the advisory lock AND writes
// changes. A disconnected former owner can never write via a new connection.
// Serializing these short transactions still lets independent HTTP actions,
// polls and grading run while a provider is thinking.
async function openAccount(pool: Pool, scope: WorkerScope, release: LanguageRelease, fatal: () => never) {
  const client = await pool.connect();
  const id = scope.learnerId;
  client.on('error', fatal);
  const locked = await client.query<{ acquired: boolean }>(
    'select pg_try_advisory_lock(hashtextextended($1,0)) as acquired', [id]);
  if (!locked.rows[0].acquired) {
    client.off('error', fatal);
    client.release();
    return;
  }
  let alive = true;
  let app: ReturnType<typeof createApplication> | undefined;
  function close() {
    if (!alive) return;
    alive = false;
    app?.journal.close();
    client.off('error', fatal);
    client.release(true);
  }

  let tail = Promise.resolve();
  function transact<T>(run: (db: PoolClient) => Promise<T>): Promise<T> {
    const result = tail.then(async () => {
      if (!alive) throw new AccessDenied();
      await client.query('begin');
      await bind(client, id);
      const { rows } = await client.query('select journal.authorize($1) as allowed', [scope.generation]);
      if (!rows[0].allowed) throw new AccessDenied();
      const value = await run(client);
      if ((await client.query('commit')).command !== 'COMMIT') throw new Error('Transaction aborted');
      return value;
    });
    tail = result.then(() => {}, error => {
      if (error instanceof AccessDenied) close();
      else fatal();
    });
    return result;
  }

  const account = await transact(async db => (await db.query<Account>(`
    select operator, synthetic, initialized, time_zone, exists(select from journal.requests where status is null) as waiting
    from journal.settings where learner_id=$1`, [id])).rows[0]);
  // Opening an existing Journal can immediately grade a pending answer.
  // A missing provider setting must never turn that into a demo judgment.
  if (!account.synthetic && process.env.JOURNAL_DEMO === '1') {
    console.error('Enabled learner requires a live worker. Check JOURNAL_MODELS.');
    fatal();
  }
  if (!account.initialized && !account.waiting) {
    close();
    return;
  }
  const storage = await transact(db => hydrate(db, id, account.time_zone, account.initialized));
  const running = new Set<string>();
  const lookups = new Map<string, Promise<Reply>>();
  const completed = new Map<string, Reply>();
  const partial = new Map<string, string>();
  let scheduled = false;

  function schedule() {
    if (scheduled || !alive) return;
    scheduled = true;
    setImmediate(() => {
      scheduled = false;
      if (alive) void publish().catch(onError);
    });
  }
  function onError(error: unknown) {
    if (!(error instanceof AccessDenied)) fatal();
  }
  function publish(verify = false) {
    if (!alive) return Promise.reject(new AccessDenied());
    const changes = detach(storage);
    if (!changes && !partial.size && !completed.size && !verify) return tail;
    const replies = [...completed], drafts = [...partial];
    completed.clear();
    partial.clear();
    return transact(async db => {
      await changes?.(db, id);
      for (const [key, text] of drafts) {
        await db.query('update journal.requests set draft=draft || $3 where learner_id=$1 and id=$2', [id, key, text]);
      }
      for (const [key, reply] of replies) {
        const result = await db.query(`update journal.requests set status=$3, response_headers=$4,
          response=$5, payload=null, finished_at=clock_timestamp() where learner_id=$1 and id=$2 and status is null`,
          [id, key, reply.status, reply.headers, reply.bytes]);
        if (!result.rowCount) throw new Error('Lost request');
      }
      for (const key of new Set([...drafts, ...replies].map(([key]) => key)))
        await db.query("select pg_notify('journal_reply', $1)", [key]);
    }).then(() => { for (const [key] of replies) running.delete(key); });
  }

  async function execute(request: Request) {
    const run = () => dispatch(app!, request, line => {
      partial.set(request.id, (partial.get(request.id) ?? '') + line);
      schedule();
    });
    if (request.path !== '/api/reader-lookup') return run();
    return oncePerLookup(storage, lookups, request, run);
  }

  const checkpoint = () => publish(true);
  app = owner.run(checkpoint, () => createApplication(storage, release, account.operator));
  await publish();

  let scanning = false, again = false;
  async function scan() {
    again = true;
    if (scanning || !alive) return;
    scanning = true;
    try {
      while (again && alive) {
        again = false;
        const requests = await transact(async db => {
          const rows = await db.query<Request>(`select id,method,path,headers,payload from journal.requests
            where learner_id=$1 and status is null and not (id=any($2::uuid[])) order by seq`, [id, [...running]]);
          for (const row of rows.rows)
            await db.query("update journal.requests set draft='' where learner_id=$1 and id=$2 and draft<>''", [id, row.id]);
          return rows.rows;
        });
        for (const request of requests) {
          running.add(request.id);
          owner.run(checkpoint, () => execute(request)).then(result => {
            if (!alive) return;
            completed.set(request.id, result);
            schedule();
          }).catch(onError);
        }
      }
    } finally { scanning = false; }
  }
  return {
    generation: scope.generation, close, alive: () => alive,
    wake: () => { void scan().catch(onError); },
    flush: () => { if (alive) void publish().catch(onError); },
    clean: () => { void transact(async db => {
      await db.query(`delete from journal.requests where learner_id=$1
        and finished_at < clock_timestamp() - interval '5 minutes'`, [id]);
      // Never expire a preview underneath an accepted confirmation. The
      // learner lock serializes this test with admission of new requests.
      if (!(await db.query('select from journal.requests where status is null limit 1')).rowCount) {
        storage.db.prepare('delete from reading_previews where created_at < ?')
          .run(new Date(Date.now() - 86400000).toISOString());
      }
    }).catch(onError); },
  };
}

// Lookup decisions are evidence. One transport retry must not supply a
// second encounter. A deliberate second tap carries a fresh request ID.
async function oncePerLookup({ db }: Projection, inFlight: Map<string, Promise<Reply>>,
  request: Request, run: () => Promise<Reply>) {
  const key = request.headers['x-journal-request'] ?? request.id;
  const fingerprint = createHash('sha256').update(request.payload).digest('hex');
  const prior = inFlight.get(key);
  if (prior) await prior;
  const receipt = db.prepare('select * from lookup_receipts where id=?').get(key);
  if (receipt) {
    const matches = receipt.fingerprint === fingerprint;
    return { status: matches ? Number(receipt.status) : 409, headers: { 'Content-Type': 'application/json' },
      bytes: Buffer.from(matches ? String(receipt.result) : '{"error":"Different lookup request."}') };
  }
  const task = run().then(result => {
    db.prepare('insert into lookup_receipts values (?,?,?,?)').run(key, fingerprint, result.status, result.bytes.toString());
    return result;
  });
  inFlight.set(key, task);
  try { return await task; } finally { inFlight.delete(key); }
}

export async function runWorker(pool: Pool, release: LanguageRelease, fatal: () => never) {
  const accounts = new Map<string, NonNullable<Awaited<ReturnType<typeof openAccount>>>>();
  let checking = false, pending = false;
  async function discover() {
    pending = true;
    if (checking) return;
    checking = true;
    try {
      while (pending) {
        pending = false;
        const enabled = await queue(pool);
        for (const [id, account] of accounts) {
          if (account.alive() && enabled.some(s => s.learnerId === id && s.generation === account.generation)) continue;
          account.close();
          accounts.delete(id);
        }
        for (const scope of enabled) {
          if (accounts.has(scope.learnerId)) continue;
          const account = await openAccount(pool, scope, release, fatal);
          if (account) accounts.set(scope.learnerId, account);
        }
        for (const account of accounts.values()) account.wake();
      }
    } catch (error) {
      if (!(error instanceof AccessDenied)) fatal();
    } finally { checking = false; }
  }
  const listener = await pool.connect();
  listener.on('error', fatal);
  listener.on('notification', ({ payload }) => {
    const account = payload && accounts.get(payload);
    if (account) account.wake();
    else void discover();
  });
  await listener.query('listen journal_request');
  await discover();
  // Notifications are a latency optimization. Scans recover missed wakeups,
  // pick up newly enabled learners, and finish work even with no web server.
  setInterval(discover, 2000);
  setInterval(() => { for (const account of accounts.values()) account.flush(); }, 50);
  setInterval(() => { for (const account of accounts.values()) account.clean(); }, 60000);
}
