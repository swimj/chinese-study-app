// The answer passed. These targets weren't demonstrated. Preserve the request
// evidence that existed then, so a later request cannot rewrite this answer.
export type Untested = { form: string; requestEventId?: string };

export function untestedReasons(items?: Untested[]) {
  return items?.map(({ form, requestEventId }) => requestEventId
    ? `${form} untested · kept due because the learner requested this form`
    : `${form} untested · off schedule because a good answer used other wording and no request named this form`);
}
