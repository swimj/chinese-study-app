// Private, exact-form evidence. Keep event order separate from judgment
// completion time: a later notice can interpret an earlier answer.
import type { Store } from '../storage/unit.ts';
import type { AdmissionBody } from '../intake/admission.ts';
import { lookupReviews } from '../intake/lookup-admission.ts';
import { eventById, events, judgments, targetByForm } from '../storage/record.ts';
import type { ExternalTriage } from '../tutor/situations/external-triage.ts';
import type { Notice } from '../tutor/situations/notice.ts';

export function targetHistory(db: Store, form: string) {
  const target = targetByForm(db, form) ?? null;
  const evidence = judgments(db).flatMap(({ body, ...record }) => {
    const { needs, uses, corrections, decisions } = body as Partial<Notice & ExternalTriage & AdmissionBody>;
    const matches = {
      needs: needs?.filter(n => n.form === form),
      uses: uses?.filter(u => u.form === form),
      corrections: corrections?.filter(c => c.form === form),
      decisions: decisions?.filter(d => d.form === form),
    };
    return Object.values(matches).some(entries => entries?.length) ? [{ ...record, ...matches }] : [];
  });
  const linked = new Set(evidence.map(j => j.eventId));
  if (target?.correction) linked.add(target.correction.eventId);
  const history = events(db).filter(e => linked.has(e.id) || e.targets.includes(form) ||
    e.context.form === form ||
    [e.context.forms, e.context.contrastPair].some(forms => Array.isArray(forms) && forms.includes(form)) ||
    (e.kind === 'addWord' && e.text === form))
    .map(e => e.kind === 'callback' && e.ref ? { ...e, originalAnswer: eventById(db, e.ref) } : e);
  const lookups = lookupReviews(db).filter(r => r.encounter.form === form)
    .map(({ at, source, body, encounter }) => ({ at, source, decision: body.decisions[0], encounter }));
  return { target, events: history, judgments: evidence, lookups };
}
