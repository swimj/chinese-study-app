// A request belongs to the learner's message. Its preparation, including
// whether it has been served or failed, lives only in the curation worker.
import type { Store } from './unit.ts';
import { requests, reservedKeys } from './curation-storage.ts';
export { recordRequest, awaitingPreparation, initializeRequests } from './curation-storage.ts';
import type { TutorAction } from './situations/core.ts';

export type PracticeRequest = Omit<Extract<TutorAction, { kind: 'practice' }>, 'kind'> & {
  eventId: string;
  encounter: string;
};

export function requestsForCuration(db: Store) {
  const requestedEvents = new Set<string>();
  const unplanned: PracticeRequest[] = [];
  const reserved = new Set<string>();
  const rows = requests(db);
  if (rows?.length) {
    for (const row of rows) {
      const eventId = String(row.event);
      requestedEvents.add(eventId);
      if (!row.decision) unplanned.push({ eventId, title: String(row.title), detail: String(row.detail),
        forms: JSON.parse(String(row.forms)), encounter: String(row.encounter) });
    }
    // Keep a grouped companion out of a second comparison until this opening is dealt.
    for (const row of reservedKeys(db)) reserved.add(String(row.key));
  }
  return { requestedEvents, unplanned, reserved };
}
