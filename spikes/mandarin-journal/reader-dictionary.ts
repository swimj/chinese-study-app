import { readFileSync } from 'node:fs';
import { parseCedictFile, type CedictEntry } from '../../scripts/lib/cc-cedict.ts';

export type LookupInput = { kind: 'tap' | 'selection'; text: string; start: number; end: number };
export type LookupAnswer = { span: string; pinyin: string; gloss: string; chunks?: string[] };
export type LocalResult = { answer: LookupAnswer | null; reason: string; occurrence?: { text: string; start: number; end: number } };
export type Dictionary = { byForm: Map<string, CedictEntry[]>; maxLength: number; hasForm(form: string): boolean };

export function loadDictionary(path: string): Dictionary {
  const byForm = new Map<string, CedictEntry[]>();
  let maxLength = 0;
  for (const entry of parseCedictFile(readFileSync(path, 'utf8'))) {
    for (const form of new Set([entry.simplified, entry.traditional])) {
      const entries = byForm.get(form);
      if (entries) entries.push(entry);
      else byForm.set(form, [entry]);
      maxLength = Math.max(maxLength, Array.from(form).length);
    }
  }
  if (!byForm.size) throw new Error(`No CC-CEDICT entries found in ${path}`);
  return { byForm, maxLength, hasForm: form => byForm.has(form) };
}

export { lookupLocal, withCatalogForms } from './reader-match.ts';
