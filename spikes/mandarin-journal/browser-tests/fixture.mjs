import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openJournal } from '../journal.ts';
import { demoFriend, demoTutor } from '../practice.ts';
import { seedCatalogue } from '../test/queued.ts';
import { buildFixture } from '../fixture.ts';

const folder = mkdtempSync(join(tmpdir(), 'journal-composers-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
process.on('SIGTERM', () => process.exit());
process.env.JOURNAL_PROFILE = 'fixture';
process.env.JOURNAL_DB = join(folder, 'fixture.sqlite');
if (process.argv[2] === 'daily-target') {
  // Use three explicit queued cards. Seed time from a
  // previous sitting and the visible card so the browser can cross the target.
  const journal = openJournal(process.env.JOURNAL_DB, { mode: 'demo', friend: demoFriend, tutor: demoTutor });
  try {
    seedCatalogue(process.env.JOURNAL_DB);
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
  const db = new DatabaseSync(process.env.JOURNAL_DB);
  try {
    const now = new Date();
    db.prepare(`UPDATE practice_state SET practice_time = ?,
      practice = json_set(practice, '$.session.shownAt', ?), revision = revision + 1 WHERE id=1`)
      .run(JSON.stringify([{ at: now.toISOString(), seconds: 540 }]), new Date(now.getTime() - 65_000).toISOString());
  } finally {
    db.close();
  }
} else if (process.argv[2] === 'correction-lesson') {
  const journal = openJournal(process.env.JOURNAL_DB, { mode: 'demo', friend: demoFriend, tutor: demoTutor });
  try {
    for (const message of ['窗台上搁着半杯茶。', '下乡这个事情并不能看待得那么绝对。']) {
      await journal.act({ id: crypto.randomUUID(), type: 'chat', source: '', message });
    }
    await journal.act({ id: 'reflect', type: 'reflect', source: '' });
    for (let i = 0; i < 150 && journal.busy(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    if (journal.busy()) throw new Error('The fixture correction was still being prepared.');
    await journal.curate();
  } finally {
    journal.close();
  }
} else if (process.argv[2] === 'open-writing') {
  const journal = openJournal(process.env.JOURNAL_DB, { mode: 'demo', friend: demoFriend, tutor: demoTutor });
  try {
    await journal.act({ id: 'practice-material', type: 'chat', source: '', message: '我最近在阳台上放了一些鸟食。' });
    await journal.act({ type: 'tutor', id: 'queue-writing', message: 'Queue practice for this passage.',
      surface: 'read', referenceId: 'riverside-kiosk/opening', source: '' });
    await journal.curate();
    await journal.act({ type: 'practice', mode: 'Daily mix', id: 'start-fixture' });
  } finally {
    journal.close();
  }
} else await buildFixture(process.env.JOURNAL_DB);
if (process.argv[2] === 'keyboard') {
  // This journey opens the tutor halfway through practice. Model a learner
  // who already read these replies, so viewport height cannot change which
  // previously taught points are eligible for the reminder shortcuts.
  const journal = openJournal(process.env.JOURNAL_DB, { mode: 'demo', friend: demoFriend, tutor: demoTutor });
  try {
    journal.confirmDisplay(journal.get().tutor.filter(m => m.role === 'assistant').map(m => ({ kind: 'tutor', id: m.id })));
    await journal.curate();
  } finally {
    journal.close();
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
await import('../server.ts');
