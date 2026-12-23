import type { JournalStorage } from './journal-storage.ts';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { LookupInput, LookupAnswer } from './reader-dictionary.ts';
import type { TextLookupSource } from './reader-lookup-input.ts';

export const feedbackRequest = z.strictObject({ id: z.string().uuid() });

// Version 1 readings retain the exact location fields already stored on disk.
type DecisionLocation = { documentId: string; blockId: string; endBlockId: string; sourceEnd: number }
  | { source: TextLookupSource };

export type Decision = DecisionLocation & {
  trigger?: 'gesture' | 'check_in_context';
  previousDecisionId?: string;
  revision?: { spanChanged: boolean; readingChanged: boolean; glossChanged: boolean };
  input: LookupInput; startedAt: string;
  result: { route: string; start: number; end: number; answer: LookupAnswer | null; evidence: object };
};

export type ReaderDecisionRow = Decision & {
  version: 1; id: string; completedAt: string;
  feedback: { type: 'marked_wrong'; at: string } | null;
};

export function compareAnswers(previous: Decision['result'], current: Decision['result']) {
  if (!previous.answer || !current.answer) throw new Error('Comparison requires two lookup answers');
  return {
    spanChanged: previous.start !== current.start || previous.end !== current.end,
    readingChanged: previous.answer.pinyin !== current.answer.pinyin,
    glossChanged: previous.answer.gloss !== current.answer.gloss,
  };
}

// Publish a complete immutable record. An exclusive link also makes simultaneous
// feedback submissions and retries preserve the first feedback timestamp.
function publish(directory: string, name: string, value: unknown) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = join(directory, '.' + randomUUID() + '.tmp');
  writeFileSync(temp, JSON.stringify(value) + '\n', { flag:'wx', mode:0o600, flush:true });
  try {
    linkSync(temp, join(directory, name));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally { unlinkSync(temp); }
}

export function readerLedger(databasePath: JournalStorage) {
  const projection = typeof databasePath !== 'string' ? databasePath : undefined;
  const directory = typeof databasePath === 'string' ? databasePath + '.lookups' : '';
  function get(id: string): ReaderDecisionRow | null {
    feedbackRequest.parse({ id });
    if (projection) {
      const row = projection.db.prepare('SELECT body FROM lookups WHERE id=?').get(id);
      return row ? JSON.parse(String(row.body)) : null;
    }
    const path = join(directory, id + '.json');
    if (!existsSync(path)) return null;
    const decision = JSON.parse(readFileSync(path, 'utf8'));
    const flag = join(directory, id + '.wrong.json');
    return { ...decision, feedback: existsSync(flag) ? JSON.parse(readFileSync(flag, 'utf8')) : null };
  }
  return {
    directory, get,
    record(decision: Decision, beforePublish?: (id: string) => void) {
      const id = randomUUID();
      beforePublish?.(id);
      const row = { version:1, id, completedAt:new Date().toISOString(), ...decision };
      if (projection) {
        projection.db.prepare('INSERT INTO lookups VALUES(?,?)').run(id, JSON.stringify({ ...row, feedback: null }));
        projection.lookupRevision++;
      } else if (!publish(directory, id + '.json', row)) {
        throw new Error('Duplicate reader decision ID');
      }
      return id;
    },
    flag(id: string) {
      feedbackRequest.parse({id});
      if (projection) {
        const row = get(id);
        if (!row) return false;
        if (!row.feedback) {
          row.feedback = { type:'marked_wrong', at:new Date().toISOString() };
          projection.db.prepare('UPDATE lookups SET body=? WHERE id=?').run(JSON.stringify(row), id);
          projection.lookupRevision++;
        }
        return true;
      }
      if (!existsSync(join(directory, id + '.json'))) return false;
      publish(directory, id + '.wrong.json', { type:'marked_wrong', at:new Date().toISOString() });
      return true;
    },
    *rows() {
      if (projection) {
        for (const row of projection.db.prepare('SELECT body FROM lookups').iterate())
          yield JSON.parse(String(row.body)) as ReaderDecisionRow;
        return;
      }
      if (!existsSync(directory)) return;
      const files = readdirSync(directory);
      for (const name of files) {
        if (!/^[\da-f-]{36}\.json$/.test(name)) continue;
        const row = get(name.slice(0, -5));
        if (row) yield row;
      }
    },
  };
}
