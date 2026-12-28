// A notice can describe the same slip twice: the expression the learner used
// and the construction that would express their meaning. Attribute targets to
// the particular words the notice identifies, including in multi-line reflections.
import type { Store } from '../storage/unit.ts';
import { targetByForm, upsertTarget, type NoticedCorrection, type RecordedEvent } from '../storage/record.ts';
import type { Notice } from '../tutor/situations/notice.ts';

type Slip = { line: string; flawedForm: string };

export function citationAnchors(form: string) {
  const parts = form.split(/…+|\.{3,}/u);
  if (parts.length > 1) return parts.filter(Boolean);
}

/** Locate the words of a citation such as 把…看得太绝对 in their written order. */
export function citedSpan(line: string, form: string): string | undefined {
  if (line.includes(form)) return form;
  const anchors = citationAnchors(form);
  if (anchors?.length) return anchorSpan(line, anchors);
}

function anchorSpan(line: string, anchors: string[]): string | undefined {
  const start = line.indexOf(anchors[0]);
  if (start < 0) return;
  let end = start + anchors[0].length;
  for (const anchor of anchors.slice(1)) {
    const next = line.indexOf(anchor, end);
    if (next < 0) return;
    end = next + anchor.length;
  }
  return line.slice(start, end);
}

/** A cloze can leave other clauses visible. The answer itself
 * must supply a complete anchor, never just the words filling a slot. */
export function recallsForm(prompt: string, answer: string, form: string): boolean {
  if (citedSpan(answer, form)) return true;
  const anchors = citationAnchors(form)?.map(part => part.replace(/^[，；、\s]+|[，；、\s]+$/gu, '')).filter(Boolean);
  if (!anchors || anchors.length < 2) return false;
  const [before, after] = prompt.split('____');
  if (after === undefined) return false;

  // Only look outside the gap across a clause boundary. Keep compact
  // constructions such as 把…看得太绝对 together.
  const boundary = /[，。；！？,;!?]/u;
  const left = before.split(boundary).slice(0, -1).join('，');
  const right = after.split(boundary).slice(1).join('，');
  return anchors.some((anchor, i) => answer.includes(anchor) &&
    (i === 0 || anchorSpan(left, anchors.slice(0, i))) &&
    (i === anchors.length - 1 || anchorSpan(right, anchors.slice(i + 1))));
}

export function attributedSlips(event: Pick<RecordedEvent, 'text'>, notice: Notice) {
  const flaws = notice.uses.filter(use => use.quality === 'flawed');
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

  return slips;
}

export function recordNoticedTargets(db: Store, event: Pick<RecordedEvent, 'id' | 'text'>, notice: Notice, at: string,
  options: { teachAttributedSlips?: boolean; teachNeeds?: boolean } = {}) {
  const entries = [...notice.needs, ...notice.uses.filter(use => use.quality === 'flawed')];
  const slips = attributedSlips(event, notice);
  // External review can introduce a correction on an existing word.
  // An unreflected chat also needs teaching when there was no substitution.
  // Keep an existing introduction for ordinary notices. Each new chat
  // point supplies its own teaching context. Completed lessons retain the
  // old attribution (and their paired recall) in the event log.
  const introductions = [...new Set(entries.map(entry => entry.form))].filter(form => {
    if (options.teachNeeds) return true;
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
    } else if (options.teachNeeds && 'evidence' in entry && introductions.includes(entry.form)) {
      const line = event.text.split('\n').find(line => line.includes(entry.evidence));
      if (!line) throw new Error('Unattributed chat need');
      correction = { eventId: event.id, line, reach: entry.evidence, form: entry.form, relatedForms: [], note: entry.note };
    }
    upsertTarget(db, {
      form: entry.form, kind: entry.kind, gloss: 'gloss' in entry ? entry.gloss : undefined, correction, origin: 'noticed', at,
    });
  }
}
