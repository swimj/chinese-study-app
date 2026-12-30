import { PRACTICE_ROLLOVER_HOUR } from '../src/practice/day.ts';
import { content } from './storage/content.ts';
import { providerOwner, type PrepareProvider } from '../src/server/provider-dispatch.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { createApplication, handle, RequestError, type JournalReply } from '../src/server/application.ts';
import type { LanguageRelease } from '../src/reading/reader-language.ts';
import type { Workspace } from './storage/records.ts';
import { AccessDenied, scoped, queue, type WorkerScope } from './storage/transaction.ts';
import { answerStatus } from './status.ts';
import { detach, hydrate } from './storage/records.ts';

type Request = {
  id: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  payload: Buffer;
};
type Reply = {
  status: number;
  headers: Record<string, string | number>;
  bytes: Buffer;
};
type Account = {
  operator: boolean;
  synthetic: boolean;
  initialized: boolean;
  time_zone: string;
  version: string;
  resume: boolean;
  continuation?: Workspace['continuation'];
};

// All ordinary fetches, including new provider calls, publish pending work
// first. Timed calls explicitly prepare their own transport before the clock
// starts. Only the account that owns the request can supply that transport.
function checkpointProviderCalls() {
  const send = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const prepare = providerOwner.getStore();
    if (!prepare) throw new Error('No journal owns this provider request');
    const call = await prepare('checkpoint');
    return call.send(url, init);
  };
  return send;
}

async function dispatch(app: ReturnType<typeof createApplication>, request: Request, draft: (text: string) => void) {
  const result: Reply = { status: 200, headers: {}, bytes: Buffer.alloc(0) };
  const reply: JournalReply = {
    headersSent: false,
    setHeader(name, value) {
      result.headers[name] = value;
    },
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
    end(value) {
      if (value) result.bytes = Buffer.from(value);
    },
    line(event) {
      const line = JSON.stringify(event) + '\n';
      if ('type' in event && event.type === 'delta') draft(line);
      else result.bytes = Buffer.from(line);
    },
  };
  await handle(
    app,
    {
      method: request.method,
      url: request.path,
      headers: request.headers,
      requestStarted: performance.now(),
      async read(limit, message) {
        if (request.payload.length > limit) throw new RequestError(413, message);
        return request.payload;
      },
    },
    reply,
  );
  return result;
}

const leaseMs = 4_000;

// Lease only a burst of work. Neither a connection nor a transaction is
// retained between commits. After a crash any worker can reclaim the burst.
// Every write checks the fencing token under the same lock as authorization.
async function openAccount(pool: Pool, scope: WorkerScope, release: LanguageRelease, fatal: () => never, send: typeof fetch) {
  const token = randomUUID();
  const id = scope.learnerId;
  const opened = await scoped(pool, scope, async (db) => {
    const {
      rows: [account],
    } = await db.query<Account>(
      `
      select operator, synthetic, initialized, time_zone, version, resume, continuation from journal.settings
      where learner_id=$1 and (claim is null or claim_until <= clock_timestamp())
        and (resume or (initialized and (wake_at is null or wake_at <= clock_timestamp())) or exists(select from journal.requests where status is null))
      for update`,
      [id],
    );
    if (!account) return;
    if (!account.synthetic && process.env.JOURNAL_DEMO === '1') {
      console.error('Enabled learner requires a live worker. Check JOURNAL_MODELS.');
      fatal();
    }
    const storage = await hydrate(db, id, account.time_zone, account.initialized, {
      version: Number(account.version),
      workingSet: true,
    });
    if (!account.resume) storage.continuation = account.continuation;
    await db.query(
      `update journal.settings set claim=$2,claim_until=clock_timestamp()+$3*interval '1 millisecond',resume=true
      where learner_id=$1`,
      [id, token, leaseMs],
    );
    return { storage, account };
  });
  if (!opened) return;
  const { storage, account } = opened;
  let alive = true;
  let app: ReturnType<typeof createApplication> | undefined;
  function close() {
    if (!alive) return;
    alive = false;
    app?.journal.close();
    storage.db.close();
  }
  let tail = Promise.resolve();
  let verifiedUntil = 0;
  function transact<T>(run: (db: PoolClient) => Promise<T>): Promise<T> {
    const result = tail.then(async () => {
      const started = performance.now();
      const value = await scoped(pool, scope, async (db) => {
        if (!alive) throw new AccessDenied();
        const held = await db.query(
          `update journal.settings set claim_until=clock_timestamp()+$3*interval '1 millisecond'
          where learner_id=$1 and claim=$2`,
          [id, token, leaseMs],
        );
        if (!held.rowCount) throw new AccessDenied();
        return run(db);
      });
      // Conservative local bound on the lease renewed by this commit.
      verifiedUntil = started + leaseMs;
      return value;
    });
    tail = result.then(
      () => {},
      (error) => {
        close();
        if (!(error instanceof AccessDenied)) fatal();
      },
    );
    return result;
  }
  let idleSince = performance.now();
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
    const changes = storage.db.dirty || completed.size || verify || !storage.before.size ? detach(storage) : undefined;
    if (!changes && !partial.size && !completed.size && !verify) return tail;
    const replies = [...completed],
      drafts = [...partial];
    completed.clear();
    partial.clear();
    return transact(async (db) => {
      await changes?.(db, id);
      for (const [key, text] of drafts) {
        await db.query('update journal.requests set draft=draft || $3 where learner_id=$1 and id=$2', [id, key, text]);
      }
      for (const [key, reply] of replies) {
        const result = await db.query(
          `update journal.requests set status=$3, response_headers=$4,
          response=$5, payload=null, finished_at=clock_timestamp() where learner_id=$1 and id=$2 and status is null`,
          [id, key, reply.status, reply.headers, reply.bytes],
        );
        if (!result.rowCount) throw new Error('Lost request');
      }
      for (const key of new Set([...drafts, ...replies].map(([key]) => key)))
        await db.query("select pg_notify('journal_reply', $1)", [key]);
    }).then(() => {
      for (const [key] of replies) running.delete(key);
    });
  }

  async function execute(request: Request) {
    const run = () =>
      dispatch(app!, request, (line) => {
        partial.set(request.id, (partial.get(request.id) ?? '') + line);
        schedule();
      });
    if (request.path !== '/api/reader-lookup') return run();
    return oncePerLookup(storage, lookups, request, run);
  }

  const sendIfAlive: typeof fetch = (url, init) => {
    if (!alive) throw new AccessDenied();
    return send(url, init);
  };
  const prepare: PrepareProvider = async (purpose) => {
    // The scan already verified this durable request. Only activity has
    // changed before a lookup decision or explanation, even in Practice.
    const start = performance.now();
    if (purpose === 'lookup' && start < verifiedUntil) return { send: sendIfAlive, saveMs: 0 };
    await publish(true);
    return { send: sendIfAlive, saveMs: performance.now() - start };
  };
  storage.image = (kind, key) => transact((db) => content(db, id).image(kind, key));
  app = providerOwner.run(prepare, () => createApplication(storage, release, account.operator));
  await publish();

  let scanning = false,
    again = false,
    parking = false;
  async function scan() {
    again = true;
    if (scanning || !alive || parking) return;
    scanning = true;
    try {
      while (again && alive) {
        again = false;
        const requests = await transact(async (db) => {
          const rows = await db.query<Request>(
            `select id,method,path,headers,payload from journal.requests
            where learner_id=$1 and status is null and not (id=any($2::uuid[])) order by seq`,
            [id, [...running]],
          );
          for (const row of rows.rows)
            await db.query("update journal.requests set draft='' where learner_id=$1 and id=$2 and draft<>''", [
              id,
              row.id,
            ]);
          return rows.rows;
        });
        for (const request of requests) {
          idleSince = performance.now();
          running.add(request.id);
          providerOwner
            .run(prepare, () => execute(request))
            .then((result) => {
              if (!alive) return;
              completed.set(request.id, result);
              schedule();
            })
            .catch(onError);
        }
      }
    } finally {
      scanning = false;
    }
  }
  return {
    generation: scope.generation,
    close,
    alive: () => alive,
    wake: () => {
      void scan().catch(onError);
    },
    flush: () => {
      if (alive) void publish().catch(onError);
    },
    maintain: async () => {
      if (!alive) return;
      if (parking) return;
      if (running.size || app!.journal.busy() || app!.growth.busy()) {
        idleSince = performance.now();
        await transact(async () => {});
        return;
      }
      if (performance.now() - idleSince < 5000) {
        await transact(async () => {});
        return;
      }
      // Stop admission before the final commit. Any racing request stays
      // durable and the next discovery scan will claim it.
      if (scanning) return;
      parking = true;
      await publish(true);
      if (!alive || running.size || storage.db.dirty || app!.journal.busy() || app!.growth.busy()) {
        parking = false;
        return;
      }
      const { retryAt, ...next } = storage.park!();
      const deadline = Math.min(next.quietAt ?? Infinity, retryAt ?? Infinity, app!.journal.nextNoticeAt() ?? Infinity);
      close();
      await scoped(pool, scope, async (db) => {
        const cleared = await db.query(
          `update journal.settings set claim=null,claim_until=null,resume=false,
          continuation=$3, wake_at=least(
            ((clock_timestamp() at time zone time_zone)::date + 1)::timestamp at time zone time_zone,
            (date_trunc('day', (clock_timestamp() at time zone time_zone) - make_interval(hours=>$4))
              + interval '1 day' + make_interval(hours=>$4)) at time zone time_zone,
            clock_timestamp()+$5*interval '1 millisecond')
          where learner_id=$1 and claim=$2`,
          [
            id,
            token,
            next,
            PRACTICE_ROLLOVER_HOUR,
            Number.isFinite(deadline) ? Math.max(0, deadline - Date.now()) : null,
          ],
        );
        if (!cleared.rowCount) return;
        await db.query(
          `delete from journal.requests where learner_id=$1
          and finished_at < clock_timestamp() - interval '5 minutes'`,
          [id],
        );
        await db.query(
          `delete from journal.reading_previews where learner_id=$1
          and created_at::timestamptz < clock_timestamp() - interval '1 day'
          and not exists(select from journal.requests where status is null)`,
          [id],
        );
      });
    },
  };
}

// Lookup decisions are evidence. One transport retry must not supply a
// second encounter. A deliberate second tap carries a fresh request ID.
async function oncePerLookup(
  { db }: Workspace,
  inFlight: Map<string, Promise<Reply>>,
  request: Request,
  run: () => Promise<Reply>,
) {
  const key = request.headers['x-journal-request'] ?? request.id;
  const fingerprint = createHash('sha256').update(request.payload).digest('hex');
  const prior = inFlight.get(key);
  if (prior) await prior;
  const receipt = db.lookupReceipts.get(key);
  if (receipt) {
    const matches = receipt.fingerprint === fingerprint;
    return {
      status: matches ? Number(receipt.status) : 409,
      headers: { 'Content-Type': 'application/json' },
      bytes: Buffer.from(matches ? String(receipt.result) : '{"error":"Different lookup request."}'),
    };
  }
  const task = run().then((result) => {
    db.lookupReceipts.set(key, { fingerprint, status: result.status, result: result.bytes.toString() });
    return result;
  });
  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}

export async function runWorker(pool: Pool, release: LanguageRelease, fatal: () => never) {
  const send = checkpointProviderCalls();
  const accounts = new Map<string, NonNullable<Awaited<ReturnType<typeof openAccount>>>>();
  let checking = false,
    pending = false;
  async function discover() {
    pending = true;
    if (checking) return;
    checking = true;
    try {
      while (pending) {
        pending = false;
        const enabled = await queue(pool);
        for (const [id, account] of accounts) {
          if (account.alive() && enabled.some((s) => s.learnerId === id && s.generation === account.generation))
            continue;
          account.close();
          accounts.delete(id);
        }
        for (const scope of enabled) {
          if (accounts.has(scope.learnerId)) continue;
          const account = await openAccount(pool, scope, release, fatal, send);
          if (account) accounts.set(scope.learnerId, account);
        }
        for (const account of accounts.values()) account.wake();
      }
    } catch (error) {
      if (!(error instanceof AccessDenied)) fatal();
    } finally {
      checking = false;
    }
  }
  const listener = await pool.connect();
  listener.on('error', fatal);
  listener.on('notification', ({ channel, payload }) => {
    if (channel === 'journal_status') return void answerStatus(pool, payload).catch(() => {
      // A failed reply counts as a missed probe. Leave ongoing work alone.
    });
    if (channel === 'journal_access') return void discover();
    const account = payload && accounts.get(payload);
    if (account && account.alive()) account.wake();
    else void discover();
  });
  await listener.query('listen journal_request; listen journal_access; listen journal_status');
  await discover();
  // Notifications are a latency optimization. Scans recover missed wakeups,
  // pick up newly enabled learners, and finish work even with no web server.
  setInterval(discover, 1000);
  setInterval(() => {
    for (const account of accounts.values()) account.flush();
  }, 50);
  setInterval(() => {
    for (const account of accounts.values())
      void account.maintain().catch((error) => {
        if (error instanceof AccessDenied) account.close();
        else fatal();
      });
  }, 1000);
}
