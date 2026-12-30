import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mock } from 'node:test';
import { demoCuration } from '../src/tools/demo-curation.ts';
import { openJournal, readJournal } from '../src/journal.ts';
import { openReaderCatalog } from '../src/reading/reader-catalog.ts';
import { demoFriend, demoTutor } from '../src/practice/practice.ts';
import { comparePair, lookupPair } from '../test/contrast.ts';
import { upsertTarget } from '../src/storage/record.ts';
import { scriptedQueued, seedCatalogue, seedQueued } from '../test/queued.ts';
import { createActivity } from '../src/activity/activity.ts';
import { preparePair, reviewWriter } from '../test/preparation-run.ts';
import { buildFixture } from '../src/tools/fixture.ts';

const demo = { mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => demoTutor(ctx) };

// Rank the openings together, even if startup compares before the last
// encounter is ready. Practice still schedules the follow-ups itself.
function lessonDeck(...picks) {
  return async input => {
    const candidates = picks.map(pick => input.candidates.find(c => c.label === pick || c.observation?.line === pick));
    if (candidates.includes(undefined)) return [];
    // Fill out the week behind them to keep the ranking stable.
    const rest = input.candidates.filter(c => !candidates.includes(c));
    return demoCuration({ ...input, candidates: [...candidates, ...rest] });
  };
}

// A focused recall can fill the gap before a lesson's follow-up.
function seedTicket() {
  const db = new DatabaseSync(process.env.JOURNAL_DB);
  try {
    upsertTarget(db, { form: '车票', origin: 'noticed', gloss: 'Train ticket', at: new Date().toISOString() });
  } finally { db.close(); }
}

const folder = mkdtempSync(join(tmpdir(), 'journal-composers-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
process.on('SIGTERM', () => process.exit());
process.env.JOURNAL_PROFILE = 'fixture';
process.env.JOURNAL_DB = join(folder, 'fixture.sqlite');
// Keep the original History entries and later passage visits at the same time.
if (process.argv[2] === 'midday') mock.timers.enable({ apis: ['Date'], now: new Date('2026-02-10T12:00:00Z') });
if (process.argv[2] === 'preparation') {
  const activity = createActivity(new DatabaseSync(process.env.JOURNAL_DB));
  const journal = openJournal(process.env.JOURNAL_DB, { ...demo, tutor: reviewWriter }, activity);
  try {
    await preparePair(activity.db, journal);
    seedQueued(activity.db, []);
  } finally {
    journal.close();
    activity.db.close();
  }
} else if (process.argv[2] === 'wrap-recall') {
  const journal = openJournal(process.env.JOURNAL_DB, demo);
  try {
    seedQueued(process.env.JOURNAL_DB, [{ kind: 'recall', prompt: '我很容易____。', hint: 'get distracted',
      translation: 'I get distracted easily.', choices: [], answer: '分心', explanation: 'Lose focus.' }]);
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
} else if (process.argv[2] === 'daily-target') {
  // One active second on the first card will reach the daily target.
  const journal = openJournal(process.env.JOURNAL_DB, demo);
  try {
    seedCatalogue(process.env.JOURNAL_DB);
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
  const db = new DatabaseSync(process.env.JOURNAL_DB);
  try {
    db.prepare('UPDATE practice_state SET practice_time = ?, revision = revision + 1 WHERE id=1')
      .run(JSON.stringify([{ at: new Date().toISOString(), seconds: 599 }]));
  } finally {
    db.close();
  }
} else if (process.argv[2] === 'contrast-lesson') {
  const path = process.env.JOURNAL_DB;
  const journal = openJournal(path, {
    ...demo, compare: async input => comparePair(input),
  });
  try {
    lookupPair(path);
    await journal.curate();
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
} else if (process.argv[2] === 'correction-lesson') {
  const tea = '窗台上搁着半杯茶。';
  const journal = openJournal(process.env.JOURNAL_DB, { ...demo, compare: lessonDeck('把…看得太绝对', '车票') });
  try {
    seedTicket();
    for (const message of [tea, '下乡这个事情并不能看待得那么绝对。']) {
      await journal.act({ id: crypto.randomUUID(), type: 'chat', source: '', message });
    }
    await journal.act({ id: 'reflect', type: 'reflect', source: '' });
    for (let i = 0; i < 150 && journal.busy(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    if (journal.busy()) throw new Error('The fixture correction was still being prepared.');
    await journal.curate();
  } finally {
    journal.close();
  }
} else if (process.argv[2] === 'saved-expression') {
  const journal = openJournal(process.env.JOURNAL_DB, demo);
  try {
    const source = '他决定做网站，第一步是了解目标受众的需求。';
    const { documentId } = await journal.importFromExtension({ sourceUrl: 'https://example.org/design',
      title: '设计网站', paragraphs: [{ text: source }] });
    const card = { kind: 'open', purpose: 'material', format: 'question', source, sourceIsEncounter: true,
      prompt: '想想你最近看到的一张海报。它的目标受众是谁？', choices: [], accepted: [],
      answer: '这张海报的目标受众是附近的居民。', explanation: 'Say who the poster is for.' };
    seedQueued(process.env.JOURNAL_DB, [
      { ...card, readingOrigin: { form: '目标受众', documentId } },
      { ...card, prompt: '谁是你博客的受众？', readingOrigin: { form: '受众', documentId: 'missing' } },
      { ...card, prompt: '“' + source + '” Who might visit the site?' },
    ]);
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
} else if (process.argv[2] === 'open-writing') {
  const journal = openJournal(process.env.JOURNAL_DB, demo);
  try {
    await journal.act({ id: 'practice-material', type: 'chat', source: '', message: '我最近在阳台上放了一些鸟食。' });
    await journal.act({ type: 'tutor', id: 'queue-writing', message: 'Queue practice for this passage.',
      surface: 'read', referenceId: 'riverside-kiosk/opening', source: '' });
    await journal.curate();
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
} else if (process.argv[2] === 'keyboard') {
  // Keep only learner requests until the scripted deck is ready.
  await buildFixture(process.env.JOURNAL_DB, input => demoCuration({ ...input, vacancies: 0 }));
  const journal = openJournal(process.env.JOURNAL_DB, {
    ...demo, compare: lessonDeck('分心', '透透气', '报备', '一群', '车票'),
  });
  try {
    seedTicket();
    journal.confirmDisplay(journal.get().tutor.filter(m => m.role === 'assistant').map(m => ({ kind: 'tutor', id: m.id })));
    await journal.curate();
  } finally {
    journal.close();
  }
  // Start the keyboard journey with a typed cloze before the week's choice.
  using db = new DatabaseSync(process.env.JOURNAL_DB);
  const deck = JSON.parse(db.prepare('SELECT practice FROM practice_state').get().practice);
  deck.cards.unshift({ ...scriptedQueued('让人觉得'), id: crypto.randomUUID(),
    hint: 'makes you feel', translation: 'The empty station makes you feel a little uneasy.' });
  db.prepare('UPDATE practice_state SET practice=?, revision=revision+1 WHERE id=1').run(JSON.stringify(deck));
} else if (process.argv[2] === 'word-senses') {
  const catalog = openReaderCatalog(process.env.JOURNAL_DB);
  for (const [pinyin, label] of [['xíng', 'to be fine, acceptable, or capable'], ['háng', 'trade, profession, line of work']]) {
    catalog.commit({
      id: crypto.randomUUID(), form: '行', instantMatch: false, expectedHash: catalog.snapshot().hash,
      flagged: () => false, model: null, promptHash: null,
      choice: { kind: 'add', pinyin, label, notes: [], reason: 'Fixture dictionary' },
    });
  }
} else if (process.argv[2] !== 'first-visit') await buildFixture(process.env.JOURNAL_DB);
if (process.argv[2] === 'old-chats') {
  using db = new DatabaseSync(process.env.JOURNAL_DB);
  const journal = JSON.parse(db.prepare('SELECT body FROM journal').get().body);
  const user = (id, text) => ({ id, role: 'user', text });
  const partner = text => ({ id: crypto.randomUUID(), role: 'assistant', text });
  journal.threads.push(
    { id: 'train', title: '坐火车去上海', turns: [user('ticket', '去上海的票买好了吗？'), partner('买好了，明早八点的车。')] },
    { id: 'weekend', title: '周末的打算', turns: [user('weekend-plan', '周六你有空吗？'), partner('有啊！')] },
    { id: 'market', title: '去菜市场', turns: [
      { ...user('morning', '你们那儿的菜市场几点开门？'), at: new Date().toISOString() },
      partner('早上六点就开门了。你想买什么？'), user('fruit', '我想买点新鲜的水果。'), partner('最近的桃子特别甜。'),
      ...Array.from({ length: 24 }, (_, i) => [user('price-' + i, '那这家店呢？'), partner('我帮你问问。')]).flat(),
    ] },
    { id: 'removed', title: 'Removed', turns: [user('gone', '不见了')] },
  );
  journal.board.deletedGroups.push('chat:removed');
  db.prepare('UPDATE journal SET body=?').run(JSON.stringify(journal));
}
if (process.argv[2] === 'practice-history') {
  // Keep the week's current deck and feedback links, with older synthetic history behind them.
  using db = new DatabaseSync(process.env.JOURNAL_DB);
  const journal = JSON.parse(db.prepare('SELECT body FROM journal').get().body);
  const attempts = db.prepare('SELECT body FROM practice_attempts ORDER BY position').all().map(row => JSON.parse(row.body));
  const insert = db.prepare('INSERT INTO practice_attempts(position, id, body) VALUES (?, ?, ?)');
  db.exec('BEGIN');
  for (let i = 0; i < 600; i++) {
    const attempt = structuredClone(attempts[i % attempts.length]);
    attempt.id = crypto.randomUUID();
    attempt.card.id = crypto.randomUUID();
    insert.run(i - 600, attempt.id, JSON.stringify(attempt));
  }
  const messages = journal.tutor.filter(turn => !turn.reference && !turn.wordIntakeId);
  journal.tutor.unshift(...Array.from({ length: 300 }, (_, i) => {
    const { role, text } = messages[i % messages.length];
    return { id: crypto.randomUUID(), role, text };
  }));
  const article = journal.reading.imports[0];
  for (let i = 0; i < 30; i++) journal.reading.imports.push({
    ...article, id: crypto.randomUUID(), title: article.title + ' ' + i, sourceUrl: article.sourceUrl + '/' + i,
  });
  db.prepare('UPDATE journal SET body=?').run(JSON.stringify(journal));
  db.exec('COMMIT');
}
if (process.argv[2] === 'saved-lesson') {
  // Reopen a lesson stored before target ranges were added to the practice view.
  const form = '形成闭环';
  const lesson = {
    id: 'feedback-loop', kind: 'lesson', purpose: 'teach', targets: [form], prompt: form, answer: form,
    source: 'Chat', explanation: 'Close the loop', choices: [],
    teaching: [
      { id: 'scene', parts: [{ kind: 'text', text: 'Your team collects customer feedback, but nobody checks what happens next.' }] },
      { id: 'example', parts: [{ kind: 'chinese', text: '每条反馈都有人跟进，才能形成闭环。',
        pinyin: 'Měi tiáo fǎnkuì dōu yǒu rén gēnjìn, cái néng xíngchéng bìhuán.' }] },
      { id: 'meaning', parts: [{ kind: 'translation', text: 'We can only close the loop if someone follows up on every comment.' }] },
    ],
  };
  const db = new DatabaseSync(process.env.JOURNAL_DB);
  try {
    db.prepare("UPDATE practice_state SET practice=json_set(practice, '$.cards[0]', json(?)), revision=revision+1 WHERE id=1")
      .run(JSON.stringify(lesson));
  } finally {
    db.close();
  }
}
if (process.argv[2] === 'legacy-reading') {
  // Keep the week's bookmark as it was stored before journals tracked sittings.
  const db = new DatabaseSync(process.env.JOURNAL_DB);
  try {
    db.exec("UPDATE journal SET body = json_remove(body, '$.reading.sittingStarts')");
  } finally {
    db.close();
  }
}
// The test process can inspect the synthetic record without exposing it over HTTP.
process.on('message', request => {
  if (request === 'snapshot') process.send(readJournal(process.env.JOURNAL_DB).view);
});
await import('../src/server/server.ts');
