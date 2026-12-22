import { untestedReasons, type Untested } from './untested.ts';
// This report quotes learner answers and cues. Treat output from a live
// journal or a copy as personal data.
import { DatabaseSync } from 'node:sqlite';
import { hasRecallShadows, recallShadowTrace } from './recall-shadow-activity.ts';
import { hasRecord } from './record.ts';
import type { RetryJudgment } from './situations/feedback.ts';

type RetryChoice = RetryJudgment['choice'];

type EvidenceBody = {
  text: string;
  reference: string;
  correct: boolean;
  reason: string;
  matchedForm?: string;
  model?: string;
  prompt?: string;
} & (
  | { kind: 'valid_alternative' }
  | { kind: 'ambiguous_cue'; learnerReading: string; intendedReading: string }
  | { kind: 'retry'; choice: RetryChoice; effectiveChoice?: RetryChoice }
);

type Evidence = { source: string; body: EvidenceBody };

const labels = {
  valid_alternative: 'Valid alternative',
  ambiguous_cue: 'Ambiguous cue',
  retry: 'Retry decision',
} satisfies Record<EvidenceBody['kind'], string>;

const limit = 25;
const noEvidence = 'No recall answer evidence recorded.';

export function answerEvidenceReport(path: string, json = false) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!hasRecord(db)) return json ? '[]' : noEvidence;
    const hasShadow = hasRecallShadows(db);
    const shadowEntry = hasShadow ? 'OR EXISTS (SELECT 1 FROM activity_recall_shadows r WHERE r.answerId = e.id)' : '';
    // Preserve the recorded judgment groups and add submitted grades and shadow
    // entries that have no such group.
    const rows = db.prepare(`WITH evidence AS (
      SELECT j.at, e.id AS answer_id,
             json_group_array(json_object('source', j.source, 'body', json(j.body_json))
               ORDER BY json_extract(j.body_json, '$.kind') = 'retry', j.rowid) AS evidence,
             MAX(j.rowid) AS ordinal
        FROM judgments j JOIN events e ON e.id = j.event_id
       WHERE j.source IN ('rule', 'tutor')
         AND (json_extract(j.body_json, '$.kind') IN ('valid_alternative', 'ambiguous_cue')
           OR (j.source = 'tutor' AND json_extract(j.body_json, '$.kind') = 'retry'))
       GROUP BY e.id, j.at
    ), entries AS (
      SELECT * FROM evidence
      UNION ALL
      SELECT e.at, e.id, '[]', e.seq
        FROM events e
       WHERE e.kind = 'answer'
         AND (json_extract(e.context_json, '$.gradeSource') IN ('rule', 'tutor', 'rule_fallback')
           ${shadowEntry})
         AND NOT EXISTS (SELECT 1 FROM evidence j WHERE j.answer_id = e.id)
    ) SELECT entries.at, entries.answer_id, e.ref AS card_id, e.text AS submission,
             json_extract(e.context_json, '$.prompt') AS cue,
             json_extract(e.context_json, '$.reference') AS reference,
             json_extract(e.context_json, '$.correct') AS correct,
             json_extract(e.context_json, '$.untested') AS untested,
             json_extract(e.context_json, '$.gradeSource') AS grade_source,
             json_extract(e.context_json, '$.tutorVerdict') AS tutor_verdict,
             entries.evidence
        FROM entries JOIN events e ON e.id = entries.answer_id
       WHERE json_extract(e.context_json, '$.kind') IS NOT 'revision'
       ORDER BY entries.at DESC, entries.ordinal DESC LIMIT ?`).all(limit);

    const entries = rows.map(row => {
      const evidence = JSON.parse(String(row.evidence)) as Evidence[];
      const [primary] = evidence;
      const answerId = String(row.answer_id);
      const shadow = hasShadow ? recallShadowTrace(db, answerId) : null;
      const gradeSource = row.grade_source;
      const tutorVerdict = row.tutor_verdict;
      if (gradeSource !== null && row.correct !== 0 && row.correct !== 1)
        throw new Error(`Missing recorded grade for answer ${answerId}`);
      const correct = gradeSource === null ? primary?.body.correct ?? false : row.correct === 1;
      return {
        at: row.at, answerId, cardId: row.card_id, cue: row.cue,
        submission: primary?.body.text ?? row.submission, reference: primary?.body.reference ?? row.reference,
        correct, gradeSource, tutorVerdict, evidence, shadow,
        untested: row.untested ? untestedReasons(JSON.parse(String(row.untested)) as Untested[]) : undefined,
      };
    });
    if (json) return JSON.stringify(entries, null, 2);
    if (!entries.length) return noEvidence;

    const lines = [`Recent recall answer evidence · ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`];
    for (const { at, answerId, cardId, cue, submission, reference, correct, untested, gradeSource, tutorVerdict, evidence, shadow } of entries) {
      const [primary] = evidence;
      const label = primary ? `${labels[primary.body.kind]} · ${primary.source}`
        : gradeSource === null && shadow ? 'Typed recall shadow' : 'Typed recall';
      const gradeLabel = gradeSource === null ? 'original grade' : 'recorded grade';
      lines.push(
        '',
        `${at} · ${label} · ${gradeLabel} ${correct ? 'correct' : 'incorrect'}`,
        `  Answer event ${answerId} · card ${cardId}`,
        `  Cue ${JSON.stringify(cue)}`,
        `  Answer ${JSON.stringify(submission)} · reference ${JSON.stringify(reference)}`,
      );
      for (const reason of untested ?? []) lines.push('  ' + reason);
      for (const entry of evidence) {
        const { body, source } = entry;
        if (body.kind === 'retry') {
          lines.push(`  Tutor retry choice ${body.choice}`, `  Retry reason ${JSON.stringify(body.reason)}`);
          if (body.effectiveChoice !== undefined) lines.push(`  Applied retry choice ${body.effectiveChoice}`);
        } else {
          if (entry !== primary) lines.push(`  ${labels[body.kind]} · ${source}`);
          lines.push(`  Reason ${JSON.stringify(body.reason)}`);
          if (body.matchedForm !== undefined) lines.push(`  Matched form ${JSON.stringify(body.matchedForm)}`);
          if (body.kind === 'ambiguous_cue') {
            lines.push(
              `  Learner reading ${JSON.stringify(body.learnerReading)}`,
              `  Intended reading ${JSON.stringify(body.intendedReading)}`,
            );
          }
        }
        if (body.model !== undefined && (entry === primary || body.model !== primary.body.model))
          lines.push(`  Model ${JSON.stringify(body.model)}`);
        if (body.prompt !== undefined && (entry === primary || body.prompt !== primary.body.prompt))
          lines.push(`  Prompt version ${JSON.stringify(body.prompt)}`);
      }
      if (shadow) {
        lines.push(`  Shadow policy ${shadow.version} · tutor judgment ${shadow.judgment}`);
        for (const [label, call] of [['Binary', shadow.binary], ['Four-way', shadow.fourWay]] as const) {
          if (!call) {
            lines.push(`  ${label} ${shadow.interrupted ? 'interrupted' : 'pending'}`);
            continue;
          }
          const outcome = call.error ?? `${call.selectedId} · probabilities ${JSON.stringify(call.probabilities)}`;
          lines.push(`  ${label} ${outcome} · ${call.elapsedMs} ms · ${call.servedModel ?? call.model}`);
        }
      }
      lines.push(`  Grade source ${gradeSource ?? 'unrecorded'}${tutorVerdict === null ? '' : ` · tutor verdict ${tutorVerdict}`}`);
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}
