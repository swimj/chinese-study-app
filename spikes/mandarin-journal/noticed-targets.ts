// A notice can describe the same slip twice: the expression the learner used
// and the construction that would express their meaning. Attribute targets to
// the particular words the notice identifies, including in multi-line reflections.
import type { DatabaseSync } from 'node:sqlite';
import { targetByForm, upsertTarget, type NoticedCorrection, type RecordedEvent } from './record.ts';
import type { Notice } from './situations/notice.ts';

type Slip = Pick<NoticedCorrection, 'line' | 'flawedForm'>;

/** Locate the words of a citation such as 把…看得太绝对 in their written order. */
export function citedSpan(line: string, form: string): string | undefined {
  if (line.includes(form)) return form;
  const ranges = citationRanges(line, form);
  if (ranges.length) return line.slice(ranges[0].start, ranges.at(-1)!.end);
}

/** Only the fixed words of a construction, leaving its intervening argument unmarked. */
export function citationRanges(line: string, form: string) {
  const parts = form.split(/…+|\.{3,}/u);
  if (parts.length === 1) return [];
  const ranges = [];
  let end = 0;
  for (const anchor of parts) {
    if (!anchor) continue;
    const start = line.indexOf(anchor, end);
    if (start < 0) return [];
    end = start + anchor.length;
    ranges.push({ start, end });
  }
  return ranges;
}

export function recordNoticedTargets(db: DatabaseSync, event: Pick<RecordedEvent, 'id' | 'text'>, notice: Notice, at: string,
  options: { teachAttributedSlips?: boolean } = {}) {
  const flaws = notice.uses.filter(use => use.quality === 'flawed');
  const entries = [...notice.needs, ...flaws];
  const lines = [...new Set(event.text.split(/\r?\n/).filter(line => line.trim()))];
  function source(evidence: string, flawedForm: string): Slip | undefined {
    const matches = lines.filter(line => line.includes(evidence));
    if (matches.length === 1) return { line: matches[0], flawedForm };
  }
  const slips = new Map<string, Slip>();
  for (const confusion of notice.confusions ?? []) {
    const slip = source(confusion.evidence, confusion.confusedForm);
    if (slip && !slips.has(confusion.form)) slips.set(confusion.form, slip);
  }
  for (const need of notice.needs) {
    // A need on its own can be a lookup or a code-switch. Only the notice's
    // attribution or a marked flawed use in its quoted words identifies a slip.
    if (slips.has(need.form)) continue;
    const matches = flaws.filter(use => citedSpan(need.evidence, use.form));
    const slip = matches.length === 1 && source(need.evidence, need.evidence);
    if (slip) slips.set(need.form, slip);
  }
  for (const use of flaws) {
    if (slips.has(use.form)) continue;
    const related = [...slips.values()].filter(slip => citedSpan(slip.flawedForm, use.form));
    const first = related[0];
    const linesWithUse = lines.filter(line => citedSpan(line, use.form));
    if (first && related.every(other => other.line === first.line && other.flawedForm === first.flawedForm))
      slips.set(use.form, first);
    else if (linesWithUse.length === 1) {
      const line = linesWithUse[0];
      slips.set(use.form, { line, flawedForm: citedSpan(line, use.form)! });
    }
  }

  // A general notice introduces newly noticed forms. External review can
  // specifically request the first correction lesson for an existing word.
  // Retain any lesson already attributed to that form.
  const introductions = [...new Set(entries.map(entry => entry.form))].filter(form => {
    const prior = targetByForm(db, form);
    return !prior || (options.teachAttributedSlips && slips.has(form) && !prior.correction);
  });
  for (const entry of entries) {
    let correction: NoticedCorrection | undefined;
    const slip = slips.get(entry.form);
    if (slip && introductions.includes(entry.form)) {
      const [form, ...relatedForms] = introductions.filter(form => {
        const other = slips.get(form);
        return other?.line === slip.line && other.flawedForm === slip.flawedForm;
      });
      // Needs come first, making the natural replacement the form to recall.
      const notes = entries.filter(item => item.form === form || relatedForms.includes(item.form)).map(item => item.note).filter(Boolean);
      correction = { eventId: event.id, ...slip, form, relatedForms, note: [...new Set(notes)].join(' ') };
    }
    upsertTarget(db, {
      form: entry.form, kind: entry.kind, gloss: 'gloss' in entry ? entry.gloss : undefined, correction, origin: 'noticed', at,
    });
  }
}
