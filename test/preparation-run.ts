import type { Store } from '../src/storage/unit.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { openJournal } from '../src/journal.ts';
import { activityStep } from '../src/activity/activity.ts';
import { catalogue, demoTutor } from '../src/practice/practice.ts';
import { addJudgment, appendEvent, upsertTarget } from '../src/storage/record.ts';
import type { TurnContext } from '../src/tutor/tutor.ts';
import { seedQueued } from './queued.ts';

// One clean recall under policy A leaves the second due a calendar day later.
export function scheduledWord(db: Store, form: string, gloss: string, clean = '2026-12-11') {
  const at = new Date(Date.parse(clean + 'T12:00:00Z') - 86_400_000).toISOString();
  upsertTarget(db, { form, origin: 'noticed', at, gloss });
  appendEvent(db, { kind: 'lesson', id: randomUUID(), at, surface: 'practice', text: '', targets: [form],
    context: { graduation: { policy: 'A', version: 'graduation-v1' } } });
  cleanRecall(db, form, clean + 'T12:00:00.000Z');
}

export function cleanRecall(db: Store, form: string, at: string) {
  const eventId = randomUUID();
  appendEvent(db, { kind: 'answer', id: eventId, at, surface: 'practice', text: form, targets: [form], context: { kind: 'recall' } });
  addJudgment(db, { id: randomUUID(), eventId, at, source: 'rule:recall-v1', body: { correct: true, targets: [form] } });
}

export async function preparePair(db: DatabaseSync, journal: ReturnType<typeof openJournal>) {
  // With another exercise available as a spacer, both reviews fit in one check.
  upsertTarget(db, { form: '修复', origin: 'noticed', gloss: 'restore', at: new Date().toISOString() });
  await journal.curate();
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  seedQueued(db, [{ ...catalogue[1], prompt: 'stairs.' }]);
  scheduledWord(db, '窗台', 'windowsill', day);
  scheduledWord(db, '楼梯', 'stairs', day);
  await journal.curate();
}

export async function reviewWriter(ctx: TurnContext) {
  if (!ctx.practiceWord) return demoTutor(ctx);
  return activityStep('model', 'Write review', async span => {
    span.usage({ usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 10 } } });
    // Let the real Journal validator reject the first draft of the second exercise.
    return demoTutor(ctx.preparationRetry ? ctx : { ...ctx, previousPrompts: [] });
  }, { provider: 'openai', model: 'gpt-5.4-mini' });
}
