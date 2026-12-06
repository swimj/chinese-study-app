// This report quotes learner answers and cues. Treat output from a live
// journal or a copy as personal data.
import { DatabaseSync } from 'node:sqlite';
import { hasRecallShadows, recallShadowTrace } from './recall-shadow-activity.ts';
import { hasRecord } from './record.ts';

type RetryChoice = 'keep' | 'release' | 'contrast';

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

export function answerEvidenceReport(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!hasRecord(db)) return noEvidence;
    const hasShadow = hasRecallShadows(db);
    // Before the shadow trial only judgments produced entries. Include a trial
    // with no annotation, while keeping the original grouping by judgment time.
    const shadowOnly = hasShadow ? `UNION ALL
      SELECT e.at, e.ref, e.id, json_extract(e.context_json, '$.prompt'), '[]', e.seq
        FROM activity_recall_shadows r JOIN events e ON e.id=r.answerId
       WHERE NOT EXISTS (SELECT 1 FROM evidence j WHERE j.answer_id=r.answerId)` : '';
    const rows = db.prepare(`WITH evidence AS (
      SELECT j.at, e.ref AS card_id, e.id AS answer_id,
             json_extract(e.context_json, '$.prompt') AS cue,
             json_group_array(json_object('source', j.source, 'body', json(j.body_json))
               ORDER BY json_extract(j.body_json, '$.kind') = 'retry', j.rowid) AS evidence,
             MAX(j.rowid) AS ordinal
        FROM judgments j JOIN events e ON e.id = j.event_id
       WHERE j.source IN ('rule', 'tutor')
         AND (json_extract(j.body_json, '$.kind') IN ('valid_alternative', 'ambiguous_cue')
           OR (j.source = 'tutor' AND json_extract(j.body_json, '$.kind') = 'retry'))
       GROUP BY e.id, j.at
    ) SELECT * FROM evidence ${shadowOnly} ORDER BY at DESC, ordinal DESC LIMIT ?`).all(limit);
    if (!rows.length) return noEvidence;

    const lines = [`Recent recall answer evidence · ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`];
    for (const row of rows) {
      const evidence = JSON.parse(String(row.evidence)) as Evidence[];
      const [primary] = evidence;
      const shadow = hasShadow ? recallShadowTrace(db, String(row.answer_id)) : null;
      if (!primary && !shadow) throw new Error('Answer evidence entry has no evidence');
      const headline = primary
        ? `${labels[primary.body.kind]} · ${primary.source} · original grade ${primary.body.correct ? 'correct' : 'incorrect'}`
        : 'Typed recall shadow · original grade incorrect';
      lines.push(
        '',
        `${row.at} · ${headline}`,
        `  Answer event ${row.answer_id} · card ${row.card_id}`,
        `  Cue ${JSON.stringify(row.cue)}`,
        `  Answer ${JSON.stringify(primary?.body.text ?? shadow?.submission)} · reference ${JSON.stringify(primary?.body.reference ?? shadow?.reference)}`,
      );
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
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}
