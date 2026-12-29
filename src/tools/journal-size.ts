// Offline only. Read the sealed bytes on a disposable duplicate, never via openJournal.
import type { State } from '../journal.ts';
import { parts, verifiedFiles } from '../../hosted/source/manifest.ts';
import { readDatabase } from '../../hosted/source/sqlite.ts';
import { readTables, tables } from '../../hosted/source/tables.ts';

function counts() {
  return { count: 0, bytes: 0, recentCount: 0, recentBytes: 0, undatedCount: 0, undatedBytes: 0 };
}
type Counts = ReturnType<typeof counts>;
type Time = string | null | undefined;

// UTF-8 value bytes, including serialized JSON as stored. Exclude the synthetic rowid.
function rowBytes({ rowid: _, ...values }: { rowid: number }) {
  return Object.values(values).reduce<number>((sum, v) => sum + (v == null ? 0 : Buffer.byteLength(String(v))), 0);
}

function measure(copy: string, manifest: string, now: number) {
  const { root, files } = verifiedFiles(copy, manifest);
  const rows = readDatabase(root, files, readTables);
  const categories = {
    answerEvents: counts(), attempts: counts(), otherPracticeEvents: counts(), curation: counts(),
    activity: counts(), conversationEvents: counts(), messages: counts(), otherRows: counts(),
    lookups: counts(), lookupFlags: counts(), lookupAdmissions: counts(), screenshots: counts(),
    developerScreenshots: counts(), catalog: counts(), previousCatalog: counts(),
  };
  const total = counts();
  function add(group: Counts, bytes: number, time?: Time) {
    const at = Date.parse(time ?? '');
    for (const target of [group, total]) {
      target.count++;
      target.bytes += bytes;
      if (!Number.isFinite(at) || at > now) {
        target.undatedCount++;
        target.undatedBytes += bytes;
      } else if (at >= now - 30 * 86400_000) {
        target.recentCount++;
        target.recentBytes += bytes;
      }
    }
  }

  const events = new Map(rows.events.map(e => [e.id, e.at]));
  const passes = new Map(rows.curation_passes.map(p => [p.id, p.at]));
  const spans = new Map(rows.activity_spans.map(s => [s.id, s.startedAt]));
  const images = new Map<string, string>();
  for (const e of rows.events) {
    const group = e.kind === 'answer' ? categories.answerEvents :
      e.surface === 'practice' ? categories.otherPracticeEvents :
      ['ask', 'chat', 'annotation'].includes(e.kind) ? categories.conversationEvents : categories.otherRows;
    add(group, rowBytes(e), e.at);
    const id = JSON.parse(e.context_json)?.attachmentId;
    if (id && e.at && (!images.has(id) || e.at < images.get(id)!)) images.set(id, e.at);
  }

  // Split the singleton body without counting the same messages twice.
  const [journal] = rows.journal;
  const state: Pick<State, 'tutor' | 'threads' | 'annotationThreads'> = JSON.parse(journal.body);
  let remaining = rowBytes(journal);
  for (const thread of [state.tutor, ...state.threads.map(t => t.turns), ...state.annotationThreads.map(t => t.messages)]) {
    let previousUser: Time;
    for (const message of thread) {
      const bytes = Buffer.byteLength(JSON.stringify(message));
      const own = ('at' in message && message.at) || (message.id && events.get(message.id));
      add(categories.messages, bytes, own || (message.role === 'assistant' ? previousUser : null));
      previousUser = message.role === 'user' ? own : null;
      remaining -= bytes;
    }
  }
  add(categories.otherRows, remaining);
  for (const attempt of rows.practice_attempts) add(categories.attempts, rowBytes(attempt), events.get(attempt.id));
  for (const table of tables) {
    if (table === 'events' || table === 'journal' || table === 'practice_attempts') continue;
    for (const row of rows[table]) {
      const bytes = rowBytes(row);
      if (table.startsWith('curation_') || table === 'opportunity_teaching') {
        add(categories.curation, bytes, 'at' in row ? row.at : 'pass' in row ? passes.get(row.pass) : null);
      } else if (table.startsWith('activity_')) {
        add(categories.activity, bytes, 'startedAt' in row ? row.startedAt : 'completedAt' in row ? row.completedAt :
          'spanId' in row ? spans.get(row.spanId) : 'answerId' in row ? events.get(row.answerId) : null);
      } else {
        add(table === 'lookup_admissions' ? categories.lookupAdmissions : categories.otherRows, bytes,
          'at' in row ? row.at : 'created_at' in row ? row.created_at : null);
      }
    }
  }

  let fileBytes = 0, sqliteBytes = 0;
  const notes = new Map(rows.dev_notes.map(n => [n.attachment_id, n.created_at]));
  for (const [path, data] of files) {
    fileBytes += data.length;
    const [part, name] = path.split('/');
    switch (part) {
      case parts.database[0]: case parts.wal[0]: case parts.shm[0]: sqliteBytes += data.length; break;
      case parts.attachments[0]: add(categories.screenshots, data.length, images.get(name.split('.')[0])); break;
      case parts.devNotes[0]: add(categories.developerScreenshots, data.length, notes.get(name.split('.')[0])); break;
      case parts.catalog[0]: add(categories.catalog, data.length); break;
      case parts.previousCatalog[0]: add(categories.previousCatalog, data.length); break;
      case parts.lookups[0]: {
        const record = JSON.parse(data.toString());
        if (name.endsWith('.wrong.json')) add(categories.lookupFlags, data.length, record.at);
        else add(categories.lookups, data.length, record.startedAt);
        break;
      }
      default: throw new Error('Unclassified sidecar');
    }
  }
  const rowCount = tables.reduce((sum, table) => sum + rows[table].length, 0);
  return { rowCount, fileCount: files.size, fileBytes, sqliteBytes, total, categories };
}

try {
  if (process.argv.length !== 4) throw new Error('Expected COPY MANIFEST');
  console.log(JSON.stringify(measure(process.argv[2], process.argv[3], Date.now()), null, 2));
} catch {
  // Paths, parse errors and SQLite diagnostics can all contain learner content.
  console.error('Cannot measure journal. Check the stopped copy and its matching manifest.');
  process.exitCode = 1;
}
