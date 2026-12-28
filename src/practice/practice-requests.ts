// A request belongs to the learner's message. Its preparation, including
// whether it has been served or failed, lives only in the curation worker.
import type { Store } from '../storage/unit.ts';
import { requests } from './curation-storage.ts';
export { recordRequest, awaitingPreparation, initializeRequests } from './curation-storage.ts';
import type { TutorAction } from '../tutor/situations/core.ts';

export type PracticeRequest = Omit<Extract<TutorAction, { kind: 'practice' }>, 'kind'> & {
  eventId: string;
  encounter: string;
};

export function requestsForCuration(db: Store) {
  const requestedEvents = new Set<string>();
  const unplanned: PracticeRequest[] = [];
  const rows = requests(db);
  if (rows?.length) {
    for (const row of rows) {
      const eventId = String(row.event);
      requestedEvents.add(eventId);
      if (!row.decision) unplanned.push({ eventId, title: String(row.title), detail: String(row.detail),
        forms: JSON.parse(String(row.forms)), encounter: String(row.encounter) });
    }
  }
  return { requestedEvents, unplanned };
}
