import { activityOutcome, type ActivityStore } from '../activity/activity.ts';
import type { readerLedger } from './reader-ledger.ts';
import type { ReaderCatalogStore, GrowthReceipt } from './reader-catalog.ts';
import { processReaderDecision, type GrowthDecision, type GrowthJudge } from './reader-growth.ts';
import { recordReaderComparison } from './reader-comparison-activity.ts';

// Lookups and pending Stash saves are the durable work lists. Both use
// the same receipt, even if publication and updating the save straddle a restart.
type StashJob = { row: GrowthDecision; finish: (receipt: GrowthReceipt) => Promise<void> };
export function startReaderGrowth(ledger: ReturnType<typeof readerLedger>, catalog: ReaderCatalogStore,
  activity?: ActivityStore, judge?: GrowthJudge) {
  const pending = new Map<string, StashJob | undefined>();
  const retryDelays = [60_000, 300_000, 1_800_000];
  const attempts = new Map<string, number>();
  let running = false;

  function enqueue(id: string, stash?: StashJob) {
    pending.set(id, stash);
    if (!running) {
      running = true;
      setImmediate(() => void drain());
    }
  }
  async function drain() {
    try {
      for (const [id, stash] of pending) {
        pending.delete(id);
        try {
          const lookup = stash ? undefined : ledger.get(id) ?? undefined;
          const row = stash?.row ?? lookup;
          if (!row) throw new Error('Missing dictionary decision');
          if (stash || catalog.needsDecision(row)) {
            const process = async () => {
              const receipt = await processReaderDecision(catalog, row, {
                judge,
                isFlagged: lookup && (() => Boolean(ledger.get(id)?.feedback)),
                onPublished: lookup && ((db, committed) => {
                  const original = lookup.previousDecisionId ? ledger.get(lookup.previousDecisionId) : lookup;
                  if (!original) throw new Error('Missing original decision for reader recheck');
                  recordReaderComparison(db, original, lookup, committed);
                }),
              });
              if (stash && receipt) await stash.finish(receipt);
              activityOutcome(receipt?.outcome ?? 'Deferred');
            };
            if (activity) await activity.background(row.feedback ? 'Dictionary feedback' : 'Dictionary growth', id, process);
            else await process();
          }
          attempts.delete(id);
        } catch (error) {
          // Keep this decision pending on disk while allowing later decisions through.
          console.error('Reader catalog could not process decision');
          const attempt = attempts.get(id) ?? 0;
          const delay = retryDelays[attempt];
          if (delay !== undefined) {
            attempts.set(id, attempt + 1);
            setTimeout(() => { if (attempts.get(id) === attempt + 1) enqueue(id, stash); }, delay).unref();
          } else attempts.delete(id);
        }
      }
    } finally {
      running = false;
    }
  }
  // Previously completed and offline decisions are cheap to skip. Restore FIFO order
  // so a second occurrence can use what the first one taught the catalog.
  for (const row of [...ledger.rows()].sort((a, b) => a.completedAt.localeCompare(b.completedAt))) enqueue(row.id);
  return Object.assign((id: string) => enqueue(id), { stash: (job: StashJob) => enqueue(job.row.id, job), busy: () => running || attempts.size > 0 });
}
