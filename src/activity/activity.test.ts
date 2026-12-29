import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { activityStep, createActivity, recordProviderUsage } from './activity.ts';
import { meterUsage } from './activity-pricing.ts';
import { traceContext } from '../reading/lookup-trace.ts';

test('context excerpts retain the edges nearest the focus and keep surrogate pairs intact', () => {
  const side = '字'.repeat(511);
  const long = side + '𠮷' + side;
  assert.deepEqual(traceContext({ before: long, focus: long, after: long, suggestedSpan: long }), {
    before: '…' + side, focus: side + '…', after: side + '…', suggestedSpan: side + '…', truncated: true,
  });
});

test('prices model usage once, preserving reported, estimated, unknown and genuine zero', () => {
  const counts = { input_tokens: 1000, output_tokens: 200, input_tokens_details: { cached_tokens: 300, cache_write_tokens: 50 },
    output_tokens_details: { reasoning_tokens: 50 } };
  const estimate = meterUsage('openai','gpt-6.2-sol',counts);
  assert.equal(estimate.cost, (650*2 + 300*.1 + 50*2.5 + 200*10) / 1e6);
  const withRetention = { ...counts, input_tokens_details: { ...counts.input_tokens_details,
    cache_write_tokens_details: { ttl_12h_tokens: 20, ttl_30m_tokens: 30 } } };
  assert.equal(meterUsage('openai','gpt-6.2-sol',withRetention).cost,
    (650*2 + 300*.1 + 30*2.5 + 20*5 + 200*10) / 1e6);
  assert.equal(meterUsage('openai','gpt-6-luna', counts).cost, (650*.1 + 300*.01 + 50*.125 + 200*.5) / 1e6);
  assert.equal(estimate.source, 'estimated');
  assert.equal(estimate.reasoning,50);
  assert.deepEqual(JSON.parse(estimate.basis!).perMillion, { input: 2, cached: .1, write: 2.5, output: 10 });
  assert.equal(meterUsage('openai','gpt-6.2-sol',{ input_tokens: 300000, output_tokens: 100 }).cost,
    (300000*4 + 100*15)/1e6);
  assert.equal(meterUsage('openai','gpt-5.4-mini-2026-03-17',{ input_tokens: 1000, output_tokens: 20 }).cost, .00084);
  assert.equal(meterUsage('openrouter','google/some-model',{ cost: 0 }).cost,0);
  assert.equal(meterUsage('openai','gpt-6.2-sol',{}).cost,null);
  assert.equal(meterUsage('openai','unknown',counts).cost,null);
  assert.equal(meterUsage('openai','gpt-6.2-sol',counts,'priority').cost,null);
  assert.equal(meterUsage('openai','gpt-6.2-sol',{ ...counts, input_tokens: 20 }).cost,null);
});

test('Terra pricing applies the full long-context rates above 272k including cached input', () => {
  const estimate = (input_tokens: number) => meterUsage('openai', 'gpt-6.1-terra', {
    input_tokens, output_tokens: 200, input_tokens_details: { cached_tokens: 300, cache_write_tokens: 50,
      cache_write_tokens_details: { ttl_12h_tokens: 20, ttl_30m_tokens: 30 } },
  });
  const standard = estimate(272_000);
  assert.equal(standard.source, 'estimated');
  assert.equal(JSON.parse(standard.basis!).asOf, '2026-12-21');
  assert.equal(standard.cost, (271650 + 300*.05 + 30*1.25 + 20*2.5 + 200*5) / 1e6);
  assert.equal(estimate(272_001).cost, (271651*2 + 300*.1 + 30*2.5 + 20*5 + 200*7.5) / 1e6);
});

test('period totals count individual attempts by start time and trace preserves complete action history', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createActivity(db);
    await store.action('Tutor', 'request', async () => {
      await activityStep('model','First', async span => {
        recordProviderUsage(span, { usage: { input_tokens: 100, output_tokens: 0 }, model: 'gpt-6.2-sol' });
      }, { provider: 'openai' });
      store.link('Process notice','event-1');
    });
    const action = store.report(1).actions[0];
    await store.background('Process notice','event-1', async () => {
      await assert.rejects(activityStep('model','Notice', async () => { throw Error('private error content'); }));
    });
    await store.action('Local lookup','other',async () => {});
    const trace = store.trace(action.id)!;
    assert.equal(trace.action.callCount,2);
    assert.equal(trace.action.unpriced,1);
    assert.equal(trace.spans.at(-1)?.phase,'background');
    assert.equal(trace.spans.at(-1)?.outcome,'error');
    assert.ok(!JSON.stringify(trace).includes('private error'));
    assert.deepEqual(store.report(1).behaviors.map(group => [group.label,group.actions,group.calls,group.unpriced]), [
      ['Tutor',1,2,1], ['Local lookup',1,0,0],
    ]);
    assert.equal(store.report(1).summary.calls,2);
    assert.equal(store.report(1).summary.backgroundCalls,1);
    assert.equal(store.report(1).actions.find(r => r.reference === 'other')?.callCount,0);
    db.prepare("UPDATE activity_spans SET startedAt='2020-01-01T00:00:00.000Z' WHERE id=?").run(action.id);
    assert.equal(store.report(1).summary.actions,1);
    assert.equal(store.report(1).summary.calls,2);
    assert.equal(store.trace(action.id)?.action.callCount,2);
    assert.equal(store.trace('missing'),null);
  } finally { db.close(); }
});

test('Model activity groups earlier chat labels without rewriting historical spans', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createActivity(db);
  await store.action('Talk lookup', 'earlier', async () => {
    await activityStep('model', 'Reader decision', async () => {});
  });
  await store.action('Chat lookup', 'current', async () => {});
  const report = store.report(1);
  assert.deepEqual(report.behaviors.map(group => [group.label, group.actions]), [['Chat lookup', 2]]);
  assert.equal(report.calls[0].actionLabel, 'Chat lookup');
  assert.equal(store.trace(report.calls[0].actionId)?.action.label, 'Chat lookup');
  for (const label of ['Quick chat', 'Talk']) {
    await store.action('Send chat message', label, async () => {
      await activityStep('job', 'Language notice · ' + label + ' · thread', async () => {});
    });
    const action = store.report(1).actions.find(row => row.reference === label)!;
    assert.equal(store.trace(action.id)?.spans[0].label, 'Language notice · Chat · thread');
  }
  assert.equal(db.prepare("SELECT label FROM activity_spans WHERE reference='earlier'").get()?.label, 'Talk lookup');
});

test('window totals include calls beyond the row limit and abandoned spans do not acquire a fictitious duration', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createActivity(db);
    await store.action('Load','ref',async () => {
      for (let n=0; n<251; n++) await activityStep('model','Step', async () => {});
    });
    const report = store.report(24);
    assert.equal(report.calls.length,250);
    assert.equal(report.summary.calls,251);
    assert.equal(report.truncatedCalls,true);
    db.prepare('UPDATE activity_spans SET finishedAt=NULL,ownerPid=2147483647 WHERE id=?').run(report.calls[0].id);
    const interrupted = createActivity(db).report(24).calls[0];
    assert.equal(interrupted.outcome,'interrupted');
    assert.equal(interrupted.finishedAt,null);
  } finally { db.close(); }
});

test('lookup timing uses complete window samples, keeps sequential calls and accepts one browser receipt', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createActivity(db);
  const wallOrigin = Date.now();
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Date, 'now', () => wallOrigin + now);
  const measure = async (id: string, serverMs: number, decisionMs: number | null, contextMs: number | null) => {
    const route = decisionMs === null ? 'Local' : contextMs === null ? 'Decision → Catalog' : 'Decision none fits → Sol';
    const received = now;
    now += 1; // Time spent reading the HTTP body before starting the action.
    await store.action('Reader lookup', id, async () => {
      // Model details come from foreground spans; the sample uses only stage elapsed times.
      if (decisionMs !== null) await activityStep('model', 'Reader decision', async span =>
        recordProviderUsage(span, { provider: 'Google', openrouter_metadata: { generation_time: 22 },
          usage: { prompt_tokens: 678, completion_tokens: 5 }, choices: ['private result'] }),
      { provider: 'openrouter', model: 'fast', reference: 'reader_decision' });
      if (contextMs !== null) await activityStep('model', 'Contextual lookup', async () => {},
        { provider: 'openai', model: 'strong', reference: 'reading_lookup' });
      store.lookupDecision(id, { latency: { route, dictionaryMs: 0, catalogMs: 0.25 }, calls: [
        ...(decisionMs === null ? [] : [{ stage: 'decision' as const, saveMs: 0, elapsedMs: decisionMs }]),
        ...(contextMs === null ? [] : [{ stage: 'context' as const, saveMs: 8, elapsedMs: contextMs }]),
      ] });
      now += serverMs - 1;
    }, received);
    const { startedAt } = db.prepare('SELECT startedAt FROM activity_spans WHERE reference=?').get(id)!;
    assert.equal(Date.parse(String(startedAt)), wallOrigin + received);
  };
  await measure('fallback', 240, 30, 200);
  await measure('hit', 40, 35, null);
  await measure('local', 2, null, null);
  await measure('older', 888, 800, null);
  db.prepare("UPDATE activity_spans SET startedAt=? WHERE reference='older'").run(new Date(Date.now() - 2 * 3600000).toISOString());
  // Push the slow action off the existing ledger's first page.
  for (let i = 0; i < 250; i++) await store.action('Other', String(i), async () => {});
  store.lookupShown('hit', 60);
  store.lookupShown('fallback', 270);
  store.lookupShown('fallback', 7);
  store.lookupShown('missing', 1000);

  const report = store.report(1);
  const { stages, routes, count, slowest } = report.lookupLatency;
  assert.equal(report.truncatedActions, true);
  assert.equal(count, 3);
  assert.deepEqual(stages.serverMs, { count: 3, median: 40, p90: 240 });
  assert.deepEqual(stages.clientMs, { count: 2, median: 165, p90: 270 });
  assert.deepEqual(stages.catalogMs, { count: 3, median: 0.25, p90: 0.25 });
  assert.deepEqual(stages.decisionMs, { count: 2, median: 32.5, p90: 35 });
  assert.deepEqual(stages.decisionSaveMs, { count: 2, median: 0, p90: 0 });
  assert.deepEqual(stages.contextSaveMs, { count: 1, median: 8, p90: 8 });
  const local = routes.find(r => r.route === 'Local')!;
  assert.deepEqual(local.stages.dictionaryMs, { count: 1, median: 0, p90: 0 });
  assert.deepEqual(local.stages.decisionMs, { count: 0, median: null, p90: null });
  const [fallback] = slowest;
  assert.equal(fallback.route, 'Decision none fits → Sol');
  assert.deepEqual(fallback.timings, {
    dictionaryMs: 0, catalogMs: 0.25, decisionSaveMs: 0, decisionMs: 30, selectorMs: null,
    contextSaveMs: 8, contextMs: 200, modelMs: 230, serverMs: 240, clientMs: 270,
  });
  assert.deepEqual(fallback.calls.map(call => call.stage), ['decision', 'context']);
  assert.deepEqual(fallback.calls[0], { stage: 'decision', model: 'fast', provider: 'openrouter',
    upstreamProvider: 'Google', providerTiming: { 'Upstream generation': 22 }, inputTokens: 678, outputTokens: 5 });
  const trace = store.trace(fallback.actionId)!;
  assert.equal(trace.action.reference, 'fallback');
  assert.deepEqual(trace.lookup, { route: fallback.route, timings: fallback.timings });
  assert.equal(store.report(24).lookupLatency.count, 4);
  assert.ok(!JSON.stringify(report).includes('private result'));
});

test('historical selector timings keep their own stage and model sum in a mixed report', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createActivity(db);
  await store.action('Reader lookup', 'old', async () => {
    await activityStep('model', 'Sense selection', async () => {}, { reference: 'reader_sense', model: 'legacy' });
  });
  db.prepare('UPDATE activity_spans SET lookupLatency=? WHERE reference=?').run(JSON.stringify({
    decisionId: 'old', route: 'Selector abstain → Sol', dictionaryMs: 1, catalogMs: 2,
    selectorMs: 300, contextMs: 200, serverMs: 510,
  }), 'old');
  await store.action('Reader lookup', 'new', async () => store.lookupDecision('new', {
    latency: { route: 'Decision → Catalog', dictionaryMs: 1, catalogMs: 1 }, calls: [{ stage: 'decision', saveMs: 0, elapsedMs: 180 }],
  }));
  const { stages, slowest } = store.report(1).lookupLatency;
  assert.deepEqual(stages.selectorMs, { count: 1, median: 300, p90: 300 });
  assert.deepEqual(stages.decisionMs, { count: 1, median: 180, p90: 180 });
  assert.deepEqual(stages.decisionSaveMs, { count: 1, median: 0, p90: 0 });
  assert.deepEqual(stages.contextSaveMs, { count: 0, median: null, p90: null });
  assert.equal(slowest[0].timings.modelMs, 500);
  assert.equal(slowest[0].calls[0].stage, 'selector');
  // Reopen a journal whose timed lookup and model row predate the input column.
  db.exec('ALTER TABLE activity_spans DROP COLUMN lookupInput');
  const trace = createActivity(db).trace(slowest[0].actionId)!;
  assert.equal(trace.lookup?.timings.modelMs, 500);
  assert.equal(trace.lookup?.timings.decisionSaveMs, null);
  assert.equal(trace.lookup?.timings.contextSaveMs, null);
  assert.equal(trace.lookup?.gesture, undefined);
  assert.equal(trace.spans[0].lookupCall, undefined);
});

test('activity journals created before lookup timing retain their history without acquiring samples', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  await createActivity(db).action('Reader lookup', 'existing', async () => {});
  db.exec(`DROP INDEX activity_lookup_decision;
    ALTER TABLE activity_spans DROP COLUMN lookupLatency;
    ALTER TABLE activity_spans DROP COLUMN providerMetadata;
    ALTER TABLE activity_spans DROP COLUMN lookupInput;`);
  const store = createActivity(db);
  assert.equal(store.report(1).summary.actions, 1);
  assert.equal(store.report(1).lookupLatency.count, 0);
  assert.equal(store.trace(store.report(1).actions[0].id)?.lookup, null);
  await store.action('Reader lookup', 'new', async () =>
    store.lookupDecision('new', { latency: { route: 'Local', dictionaryMs: 0.12, catalogMs: 0.7 }, calls: [] }));
  assert.equal(createActivity(db).report(1).lookupLatency.count, 1);
});

test('slowest ten and nearest-rank p90 are computed over the full lookup cohort', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createActivity(db);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (let i = 1; i <= 12; i++) {
    await store.action('Reader lookup', String(i), async () => {
      store.lookupDecision(String(i), { latency: { route: 'Local', catalogMs: i, dictionaryMs: 0 }, calls: [] });
      now += i;
    });
  }
  const { stages, slowest } = store.report(1).lookupLatency;
  assert.deepEqual(stages.serverMs, { count: 12, median: 6.5, p90: 11 });
  assert.deepEqual(slowest.map(row => row.timings.serverMs), [12,11,10,9,8,7,6,5,4,3]);
});

test('a session found in the newest 250 actions includes earlier actions and all their calls exactly once', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createActivity(db);
  const first = '2020-01-01T00:00:00.000Z';
  await store.action('Answer practice card', 'submission', async () => {
    store.practice('one', 'Daily mix', 'answer');
    store.link('Feedback', 'submission');
    await activityStep('model', 'Grade', async span => {
      recordProviderUsage(span, { usage: { cost: 0.01 } });
    }, { provider: 'openrouter' });
  });
  db.prepare('UPDATE activity_spans SET startedAt=?,finishedAt=?').run(first, first);
  await store.action('Practice lookup', 'gesture', async () => store.practice('one', 'Daily mix', 'lookup'));
  for (let i = 0; i < 251; ++i) {
    await store.action('Next', String(i), async () => store.practice('one', 'Daily mix'));
  }
  await store.background('Feedback', 'submission', async () => {
    await activityStep('model', 'Explain', async () => {});
    await activityStep('model', 'Retry', async span => {
      recordProviderUsage(span, { usage: { cost: 0.02 } });
    }, { provider: 'openrouter' });
  });
  const report = store.report(1);
  assert.equal(report.truncatedActions, true);
  assert.equal(report.summary.actions, 252);
  assert.equal(report.summary.calls, 2);
  assert.equal(report.behaviors.find(row => row.label === 'Next')?.actions, 251);
  assert.equal(report.actions.length, 1);
  const [entry] = report.actions;
  assert.equal(entry.kind, 'session');
  assert.deepEqual([entry.startedAt, entry.answered, entry.lookups, entry.callCount, entry.knownUsd, entry.unpriced],
    [first, 1, 1, 3, 0.03, 1]);
  const actions = store.sessionActions(entry.id);
  assert.deepEqual(actions.map(row => row.reference), ['submission', 'gesture', ...Array.from({ length: 251 }, (_, i) => String(i))]);
  assert.equal(actions[0].callCount, 3);
  assert.equal(entry.finishedAt, actions.at(-1)?.finishedAt);
  assert.equal(entry.latestAt, actions.at(-1)?.startedAt);
  assert.equal(store.trace(actions[0].id)?.spans.filter(span => span.phase === 'background').length, 3);
});

test('upgrading a ledger leaves earlier practice actions ungrouped, even with matching labels', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  await createActivity(db).action('Prepare practice', 'legacy', async () => {});
  db.exec(`DROP INDEX activity_by_session;
    ALTER TABLE activity_spans DROP COLUMN practiceSessionId;
    ALTER TABLE activity_spans DROP COLUMN practiceMode;
    ALTER TABLE activity_spans DROP COLUMN practiceEvent;`);
  const store = createActivity(db);
  await store.action('Prepare practice', 'resume', async () => store.practice('one', 'Daily mix'));
  const [session, old] = store.report(1).actions;
  assert.equal(session.kind, 'session');
  assert.equal(old.kind, 'action');
  assert.equal(store.trace(old.id)?.action.reference, 'legacy');
  assert.deepEqual(store.sessionActions(session.id).map(a => a.reference), ['resume']);
});
