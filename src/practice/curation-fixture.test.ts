import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { CurationInput } from './curation-pool.ts';
import type { CurationView } from './curation-view.ts';
import type { Group } from './curation-report.ts';
import { buildFixture } from '../tools/fixture.ts';
import { openJournal } from '../journal.ts';
import { demoFriend, demoTutor } from './practice.ts';

type Trace = {
  session?: string; form?: string;
  cards: {
    card: string; reason: string; presented: string | null; decision: string | null;
    pass: string | null; revision: string | null; detail: { parent?: string };
    events: { id: string }[]; teaching: { event_id: string }[];
  }[];
  passes: {
    id: string; input: CurationView; snapshot: CurationInput;
    members: { candidate: string; key: string; decision: string | null; assessment: string | null }[];
    decisions: { id: string; revision: string; forms: string[]; group: Group }[];
  }[];
};

async function playFixture(path: string) {
  const fixture = await buildFixture(path);
  const session = fixture.practice.session!.id;
  const queued = fixture.practice.card!;
  assert.ok(queued.choices.includes('只是'));
  const journal = openJournal(path, {
    mode: 'demo', tutor: async ctx => demoTutor(ctx), friend: async ctx => demoFriend(ctx),
  });
  try {
    await journal.act({ id: randomUUID(), type: 'answer', cardId: queued.id, answer: '只是' });
    const opening = (await journal.act({ id: randomUUID(), type: 'next', cardId: queued.id })).practice.card!;
    assert.equal(opening.kind, 'refresh');
    assert.match(opening.prompt, /分心/);
    journal.confirmDisplay([{ kind: 'card', session, id: opening.id }]);
    const reveal = randomUUID();
    await journal.act({ id: reveal, type: 'refreshChoice', cardId: opening.id, choice: 'refreshed' });
    const recall = (await journal.act({ id: randomUUID(), type: 'wrapPractice', sessionId: session })).practice.card!;
    assert.equal(recall.kind, 'recall');
    const answer = randomUUID();
    const answered = await journal.act({ id: answer, type: 'answer', cardId: recall.id, answer: '分心' });
    assert.equal(answered.practice.result?.correct, true);
    await journal.act({ id: randomUUID(), type: 'next', cardId: recall.id });
    await journal.curate(); // A later comparison must leave the session's original decision intact.
    return { session, queued, opening, reveal, recall, answer };
  } finally { journal.close(); }
}

test('the fixture CLI identifies requested practice and traces a prepared opening and its recall to the same comparison', async t => {
  const root = mkdtempSync(join(tmpdir(), 'journal-trace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'fixture.sqlite');
  const { session, queued, opening, reveal, recall, answer } = await playFixture(path);

  const cli = (...args: string[]) => execFileSync(process.execPath,
    [fileURLToPath(new URL('../tools/journal-cli.ts', import.meta.url)), 'trace', ...args],
    { env: { ...process.env, JOURNAL_DB: path, OPENAI_API_KEY: '' }, encoding: 'utf8' });
  const trace: Trace = JSON.parse(cli('--session', session, '--json'));
  assert.equal(trace.session, session);
  assert.equal(trace.cards[0].card, queued.id);
  assert.equal(trace.cards[0].reason, 'Prepared opening');
  assert.ok(trace.cards[0].decision);
  assert.ok(trace.passes.some(pass => pass.snapshot.candidates.some(c => c.request?.forms.includes('只是'))));
  const prepared = trace.cards.find(c => c.card === opening.id)!;
  assert.equal(prepared.reason, 'Prepared opening');
  assert.ok(prepared.presented && prepared.decision && prepared.pass);
  assert.equal(prepared.teaching[0].event_id, reveal);
  const owed = trace.cards.find(c => c.card === recall.id)!;
  assert.equal(owed.reason, 'Owed follow-up');
  assert.equal(owed.detail.parent, opening.id);
  assert.equal(owed.events[0].id, answer);
  assert.equal(owed.decision, prepared.decision);
  assert.equal(owed.pass, prepared.pass);
  const pass = trace.passes.find(p => p.id === prepared.pass)!;
  const chosen = pass.decisions.find(d => d.id === prepared.decision)!;
  assert.equal(chosen.revision, prepared.revision);
  assert.deepEqual(chosen.forms, ['分心']);
  assert.equal(chosen.group.decision, 'selected');
  assert.equal(chosen.group.introduction, 'refresh');
  assert.ok(chosen.group.rationale.trim());
  assert.ok(pass.members.some(m => m.decision === null), 'the report includes unchosen alternatives');
  assert.equal(pass.members.length, pass.snapshot.candidates.length);
  for (const { id, key } of pass.snapshot.candidates) {
    const member = pass.members.find(m => m.candidate === id && m.key === key)!;
    if (!member.decision) {
      assert.equal(member.assessment, null);
      continue;
    }
    const decision = pass.decisions.find(d => d.id === member.decision)!;
    assert.ok(member.assessment?.trim());
    assert.equal(decision.group.members.find(m => m.id === id)?.rationale, member.assessment);
  }
  const text = cli('--session', 'latest');
  assert.ok(text.includes('Session ' + session));
  assert.ok(text.includes('decision ' + chosen.id + ' · pass ' + pass.id));
  assert.ok(text.includes(chosen.group.rationale));

  // Compare the form search against all frozen snapshots, including passes that served no cards.
  using db = new DatabaseSync(path, { readOnly: true });
  const frozen = db.prepare('SELECT id, input_json, snapshot_json FROM curation_passes ORDER BY seq').all().map(row => ({
    id: row.id, input: JSON.parse(String(row.input_json)) as CurationView,
    snapshot: JSON.parse(String(row.snapshot_json)) as CurationInput,
  }));
  assert.deepEqual(pass.input, frozen.find(p => p.id === pass.id)?.input);
  const expected = frozen.filter(p => p.snapshot.candidates.some(c => c.forms.includes('分心')));
  assert.ok(!expected.at(-1)!.input.candidates.some(c => c.forms.includes('分心')));
  assert.ok(expected.length >= 2);
  const history: Trace = JSON.parse(cli('--form', '分心', '--json'));
  assert.equal(history.form, '分心');
  assert.deepEqual(history.passes.map(p => p.id), expected.map(p => p.id));
  assert.deepEqual(history.cards.map(c => c.card), [opening.id, recall.id]);
});
