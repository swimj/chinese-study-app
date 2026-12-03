// This report quotes learner answers and cues. Treat output from a live
// journal or a copy as personal data.
import { DatabaseSync } from 'node:sqlite';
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
    const rows = db.prepare(`
      SELECT j.at, e.ref AS card_id, e.id AS answer_id,
             json_extract(e.context_json, '$.prompt') AS cue,
             json_group_array(json_object('source', j.source, 'body', json(j.body_json))
               ORDER BY json_extract(j.body_json, '$.kind') = 'retry', j.rowid) AS evidence
        FROM judgments j JOIN events e ON e.id = j.event_id
       WHERE j.source IN ('rule', 'tutor')
         AND (json_extract(j.body_json, '$.kind') IN ('valid_alternative', 'ambiguous_cue')
           OR (j.source = 'tutor' AND json_extract(j.body_json, '$.kind') = 'retry'))
       GROUP BY e.id, j.at
       ORDER BY j.at DESC, MAX(j.rowid) DESC
       LIMIT ?
    `).all(limit);
    if (!rows.length) return noEvidence;

    const lines = [`Recent recall answer evidence · ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`];
    for (const row of rows) {
      const evidence = JSON.parse(String(row.evidence)) as [Evidence, ...Evidence[]];
      const [primary] = evidence;
      const { body, source } = primary;
      lines.push(
        '',
        `${row.at} · ${labels[body.kind]} · ${source} · original grade ${body.correct ? 'correct' : 'incorrect'}`,
        `  Answer event ${row.answer_id} · card ${row.card_id}`,
        `  Cue ${JSON.stringify(row.cue)}`,
        `  Answer ${JSON.stringify(body.text)} · reference ${JSON.stringify(body.reference)}`,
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
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}
