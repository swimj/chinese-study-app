// This report quotes learner answers and cues. Treat output from a live
// journal or a copy as personal data.
import { DatabaseSync } from 'node:sqlite';
import { hasRecord } from './record.ts';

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
);

const limit = 25;
const noEvidence = 'No recall answer evidence recorded.';

export function answerEvidenceReport(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!hasRecord(db)) return noEvidence;
    const rows = db.prepare(`
      SELECT j.at, j.source, j.body_json, e.ref AS card_id, e.id AS answer_id,
             json_extract(e.context_json, '$.prompt') AS cue
        FROM judgments j JOIN events e ON e.id = j.event_id
       WHERE j.source IN ('rule', 'tutor')
         AND json_extract(j.body_json, '$.kind') IN ('valid_alternative', 'ambiguous_cue')
       ORDER BY j.at DESC, j.rowid DESC
       LIMIT ?
    `).all(limit);
    if (!rows.length) return noEvidence;

    const lines = [`Recent recall answer evidence · ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`];
    for (const row of rows) {
      const body = JSON.parse(String(row.body_json)) as EvidenceBody;
      const kind = body.kind === 'valid_alternative' ? 'Valid alternative' : 'Ambiguous cue';
      lines.push(
        '',
        `${row.at} · ${kind} · ${row.source} · original grade ${body.correct ? 'correct' : 'incorrect'}`,
        `  Answer event ${row.answer_id} · card ${row.card_id}`,
        `  Cue ${JSON.stringify(row.cue)}`,
        `  Answer ${JSON.stringify(body.text)} · reference ${JSON.stringify(body.reference)}`,
        `  Reason ${JSON.stringify(body.reason)}`,
      );
      if (body.matchedForm !== undefined) lines.push(`  Matched form ${JSON.stringify(body.matchedForm)}`);
      if (body.kind === 'ambiguous_cue') {
        lines.push(
          `  Learner reading ${JSON.stringify(body.learnerReading)}`,
          `  Intended reading ${JSON.stringify(body.intendedReading)}`,
        );
      }
      if (body.model !== undefined) lines.push(`  Model ${JSON.stringify(body.model)}`);
      if (body.prompt !== undefined) lines.push(`  Prompt version ${JSON.stringify(body.prompt)}`);
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}
