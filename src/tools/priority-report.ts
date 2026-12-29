// Prints what the journal would practice next and why, without opening the
// journal for work. Reads the fixture by default; --copy or --live reads those.
// Its output quotes the learner's words, so treat a report on real data like a copy.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { copyPath, fixturePath, livePath } from '../storage/storage.ts';
import { isAdmission, type AdmissionBody } from '../intake/admission.ts';
import { lookupReviews } from '../intake/lookup-admission.ts';
import { CONTRAST_CORRECT_DAYS } from '../practice/contrast.ts';
import { learningDay } from '../practice/day.ts';
import { practicePriorities, storedZone, zoneOf } from '../journal.ts';
import { lifecycle, POLICY_IDS, type Lifecycle, type PolicyId } from '../practice/lifecycle.ts';
import { practiceHistoryByForm } from '../practice/practice.ts';
import { signalsFrom, type Signal } from '../practice/priority.ts';
import { events, hasRecord, judgments, meta, targets, type JudgmentRecord, type RecordedEvent } from '../storage/record.ts';
import type { Notice } from '../tutor/situations/notice.ts';

/** One newly taught word in the graduation experiment, replayed under every policy. */
export type ExperimentRow = { form: string; taughtAt: string; taughtOn: string; assigned: PolicyId; version: string; under: Record<PolicyId, Lifecycle> };
/** Per policy: its assigned words, and every taught word scored in shadow as if it had that policy. */
export type PolicyScore = { words: number; graduated: number; checkupsTaken: number; checkupsPassed: number; recallsToGraduate: number[] };

/**
 * The graduation experiment, derived from the record. Each word taught on a lesson
 * card keeps the policy it was assigned; the same evidence is replayed under every
 * policy. Shadow scores are counterfactual: the recalls actually asked for followed
 * the assigned policy's schedule. Days are the learner's days in zone.
 */
export function graduationExperiment(signals: Signal[], zone: string) {
  const rows: ExperimentRow[] = [];
  const lessons = signals.filter((s) => s.role === 'taught' && s.graduation && s.at).sort((a, b) => a.at!.localeCompare(b.at!));
  for (const lesson of lessons) {
    if (rows.some((r) => r.form === lesson.form)) continue;
    const outcomes = signals
      .filter((s) => s.form === lesson.form && s.exercise && s.at)
      .map((s) => ({ at: s.at!, correct: s.role !== 'missed', typed: s.exercise === 'recall' }));
    const under = Object.fromEntries(POLICY_IDS.map((p) => [p, lifecycle(p, lesson.at!, outcomes, zone)])) as Record<PolicyId, Lifecycle>;
    rows.push({ form: lesson.form, taughtAt: lesson.at!, taughtOn: learningDay(lesson.at!, zone), assigned: lesson.graduation!.policy, version: lesson.graduation!.version, under });
  }
  const score = (lives: Lifecycle[]): PolicyScore => ({
    words: lives.length,
    graduated: lives.filter((l) => l.recallsToGraduate !== null).length,
    checkupsTaken: lives.reduce((n, l) => n + l.checkups.length, 0),
    checkupsPassed: lives.reduce((n, l) => n + l.checkups.filter((c) => c.passed).length, 0),
    recallsToGraduate: lives.flatMap((l) => (l.recallsToGraduate === null ? [] : [l.recallsToGraduate])),
  });
  const assigned = Object.fromEntries(POLICY_IDS.map((p) => [p, score(rows.filter((r) => r.assigned === p).map((r) => r.under[p]))])) as Record<PolicyId, PolicyScore>;
  const shadow = Object.fromEntries(POLICY_IDS.map((p) => [p, score(rows.map((r) => r.under[p]))])) as Record<PolicyId, PolicyScore>;
  return { rows, assigned, shadow };
}

const place = (l: Lifecycle) =>
  l.state === 'first' ? 'first recall'
  : l.state === 'settling' ? `${l.clean}/${l.needed} clean, due ${l.due}`
  : l.state === 'graduated' ? `graduated, check-up ${l.due}`
  : `checked ${l.checkups.at(-1)!.passed ? 'pass' : 'miss'}`;
const describeScore = (s: PolicyScore) => {
  const mean = s.recallsToGraduate.length ? (s.recallsToGraduate.reduce((a, b) => a + b, 0) / s.recallsToGraduate.length).toFixed(1) : '–';
  return `${s.words} ${s.words === 1 ? 'word' : 'words'} · ${s.graduated} graduated · check-ups ${s.checkupsPassed}/${s.checkupsTaken} passed · ${mean} recalls to graduate`;
};
export function experimentText(experiment: ReturnType<typeof graduationExperiment>): string[] {
  const lines = ['', `Graduation experiment · ${experiment.rows.length} ${experiment.rows.length === 1 ? 'word' : 'words'} taught on lesson cards`];
  if (!experiment.rows.length) return lines;
  for (const r of experiment.rows)
    lines.push(`  ${r.form} · taught ${r.taughtOn} · assigned ${r.assigned} (${r.version})
         ` +
      POLICY_IDS.map((p) => `${p}${p === r.assigned ? '*' : ''}: ${place(r.under[p])}`).join(' · '));
  lines.push('  Assigned (each policy over its own words)');
  for (const p of POLICY_IDS) lines.push(`    ${p}: ${describeScore(experiment.assigned[p])}`);
  lines.push('  Shadow (every word replayed under each policy)');
  for (const p of POLICY_IDS) lines.push(`    ${p}: ${describeScore(experiment.shadow[p])}`);
  return lines;
}

type ReadCheck = {
  eventId: string;
  cardId: string | null;
  at: string | null;
  form: string;
  recognition: 'known' | 'not_known';
  flagged: boolean;
};

function recentReadChecks(events: RecordedEvent[], limit: number): ReadCheck[] {
  const flagged = new Set(events.filter(event => event.kind === 'flag').map(event => event.ref));
  return events.flatMap<ReadCheck>(event => {
    const { recognition } = event.context;
    const [form] = event.targets;
    if (event.kind !== 'answer' || event.context.kind !== 'read' || !form ||
        (recognition !== 'known' && recognition !== 'not_known')) return [];
    return [{
      eventId: event.id, cardId: event.ref, at: event.at, form, recognition, flagged: flagged.has(event.id),
    }];
  }).reverse().slice(0, limit);
}

function describeAnswerJudgment({ source, body }: JudgmentRecord) {
  const { kind, correct, reason } = body as { kind?: unknown; correct?: unknown; reason?: unknown };
  return [source, typeof kind === 'string' && kind, typeof correct === 'boolean' && (correct ? 'correct' : 'incorrect'),
    typeof reason === 'string' && reason].filter(Boolean).join(' · ');
}

export function priorityReport(path: string, now = new Date(), limit = 25) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!hasRecord(db)) throw new Error('This journal has no record yet. Open it once with the current version.');
    const zone = zoneOf(db);
    const priority = practicePriorities(db, now, zone);
    const { contrasts } = priority;
    const ranked = priority.ranked();
    const allTargets = targets(db);
    const allEvents = events(db);
    const byId = new Map(allEvents.map((e) => [e.id, e]));
    // Retry decisions describe session work. The priority report counts the
    // learning record that existed independently of those decisions.
    const allJudgments = judgments(db).filter(j => j.source !== 'tutor' || (j.body as { kind?: string }).kind !== 'retry');
    const judged = new Set(allJudgments.map((j) => j.eventId));
    const imported = meta(db, 'hosted_import');
    const byOrigin = new Map<string, number>();
    for (const t of allTargets) byOrigin.set(t.origin, (byOrigin.get(t.origin) ?? 0) + 1);
    const lines = [
      `Record · ${allEvents.length} events (${judged.size} judged) · ${allJudgments.length} judgments · judging events from ${meta(db, 'judge_from') ?? '?'}`,
      `Targets · ${[...byOrigin].map(([k, v]) => k + ' ' + v).join(' · ') || 'none'}`,
      imported ? 'Hosted import · ' + imported : 'Hosted import · none',
      `Learning days · local days in ${zone}${storedZone(db) ? '' : ' (the server’s zone; the browser has not reported one)'}`,
      '',
      `Open: ${ranked.filter((r) => r.pressing).length} weaknesses or settling words · new words admitted today: ${ranked.filter((r) => r.fresh).length}`,
      `Top ${Math.min(limit, ranked.length)} of ${ranked.length} with any priority`,
    ];
    for (const r of ranked.slice(0, limit))
      lines.push(`  ${r.score.toFixed(2).padStart(5)}  ${r.target.form}${r.target.gloss ? ' · ' + r.target.gloss.slice(0, 40) : ''}  [${r.target.origin}] ${r.purpose}${r.stage ? ' · ' + r.stage : ''}${r.contrast ? ' · contrast' : ''}\n         ${r.reasons.join(' · ')}`);
    const historyByForm = practiceHistoryByForm(allEvents);
    const admissionHistory = priority.learnerWithdrawals.size ? [
      ...allJudgments.filter(j => isAdmission(j.source)).map(j => ({ ...j, body: j.body as AdmissionBody })),
      ...lookupReviews(db),
    ].flatMap(({ at, source, body }) => body.decisions.map(d => ({ ...d, at, source }))) : [];
    const byEvent = new Map<string, JudgmentRecord[]>();
    if (priority.learnerWithdrawals.size) for (const judgment of allJudgments) {
      if (isAdmission(judgment.source)) continue;
      const rows = byEvent.get(judgment.eventId) ?? [];
      rows.push(judgment);
      byEvent.set(judgment.eventId, rows);
    }
    const retired = [...priority.retired].sort().map(form => {
      const history = historyByForm.get(form) ?? [];
      const counts = new Map<string, number>();
      for (const event of history) counts.set(event.kind, (counts.get(event.kind) ?? 0) + 1);
      const answers = history.filter(e => e.kind === 'answer').map(e => ({
        eventId: e.id, at: e.at, submission: e.text,
        correct: typeof e.context.correct === 'boolean' ? e.context.correct : null,
        revealed: e.context.outcome === 'revealed',
      }));
      return { form, counts: Object.fromEntries(counts), lastAnswer: answers.at(-1) ?? null,
        ...(priority.learnerWithdrawals.has(form) && { reason: 'removed in practice',
          answers: answers.map(answer => ({ ...answer, judgments: byEvent.get(answer.eventId) ?? [] })),
          admissions: admissionHistory.filter(d => d.form === form) }) };
    });
    for (const learnerRemoved of [false, true]) {
      lines.push('', learnerRemoved ? 'Removed by the learner' : 'Retired by rejudge');
      const group = retired.filter(row => Boolean(row.reason) === learnerRemoved);
      if (!group.length) lines.push('  None');
      for (const { form, counts, lastAnswer, reason, answers, admissions } of group) {
        const history = Object.entries(counts).map(([kind, count]) => `${count} ${kind}${count === 1 ? '' : kind === 'refresh' ? 'es' : 's'}`);
        lines.push(`  ${form} · ${reason ? reason + ' · ' : ''}${history.join(' · ') || 'no recorded practice'}`);
        for (const entry of answers ?? (lastAnswer ? [lastAnswer] : [])) {
          const answer = entry.revealed ? 'Show me' : JSON.stringify(entry.submission);
          const grade = entry.correct === null ? '' : entry.correct ? ' · correct' : ' · incorrect';
          lines.push(`    ${answers ? 'Answer' : 'Latest answer'} · ${answer}${grade}`);
          if (answers) for (const judgment of byEvent.get(entry.eventId) ?? [])
            lines.push('      ' + describeAnswerJudgment(judgment));
        }
        for (const decision of admissions ?? [])
          lines.push(`    ${decision.source} · ${decision.admit ? 'admit' : 'decline'} · ${decision.reason}`);
      }
    }
    lines.push('', 'Practised contrasts');
    if (!contrasts.size) lines.push('  None identified');
    for (const [target, pairs] of contrasts)
      for (const pair of pairs)
        lines.push(`  ${target} / ${pair.confusedForm} · ${pair.state} · ${pair.correctDays} correct choice days (retire at ${CONTRAST_CORRECT_DAYS})`);
    const needs = allJudgments
      .filter((j) => !j.source.startsWith('rule:') && (j.body as Notice).needs?.length)
      .slice(-10)
      .reverse();
    if (needs.length) {
      lines.push('', 'Latest needs noticed');
      for (const j of needs) {
        const event = byId.get(j.eventId);
        const origin = event?.kind === 'chat' ? ` · ${event.context.quick ? 'Quick chat' : 'Talk'} · ${event.ref}` : '';
        for (const n of (j.body as Notice).needs) lines.push(`  ${j.at.slice(0, 16).replace('T', ' ')}${origin} · ${n.form} (${n.gloss}) from “${n.evidence}”${n.note ? ' · ' + n.note : ''}`);
      }
    }
    const readChecks = recentReadChecks(allEvents, limit);
    lines.push('', 'Recent read checks');
    if (!readChecks.length) lines.push('  None recorded');
    for (const check of readChecks) {
      const when = check.at?.slice(0, 16).replace('T', ' ') ?? 'Undated';
      const response = check.recognition === 'known' ? 'Knew it' : "Didn't know";
      lines.push(`  ${when} · ${check.form} · ${response}${check.flagged ? ' · flagged' : ''}`);
    }
    const experiment = graduationExperiment(signalsFrom(allJudgments, byId), zone);
    lines.push(...experimentText(experiment));
    return { text: lines.join('\n'), ranked, retired, contrasts: Object.fromEntries(contrasts), readChecks, experiment };
  } finally {
    db.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const limit = Number(process.argv.find((a) => a.startsWith('--limit='))?.split('=')[1]) || 25;
    const profile = process.argv.includes('--live') ? 'live' : process.argv.includes('--copy') ? 'copy' : process.env.JOURNAL_PROFILE;
    const checkout = join(import.meta.dirname, '../..');
    const path = process.env.JOURNAL_DB || (profile === 'live' ? livePath() : profile === 'copy' ? copyPath(checkout) : fixturePath(checkout));
    const report = priorityReport(path, new Date(), limit);
    if (process.argv.includes('--json')) {
      const { retired, contrasts, readChecks, experiment } = report;
      const ranked = report.ranked.slice(0, limit).map(({ life, ...r }) => r);
      console.log(JSON.stringify({ ranked, retired, contrasts, readChecks, experiment }, null, 2));
    } else console.log(report.text);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
