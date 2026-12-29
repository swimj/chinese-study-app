import { z } from 'zod';
import { activityOutcome, type ActivityStore } from '../activity/activity.ts';
import { traceContext } from './lookup-trace.ts';
import { lookupRequest, resolveLookupRange, validFocus, type MessageSource, type PracticeVisit } from './reader-lookup-input.ts';
import { compareAnswers, type readerLedger, type ReaderDecisionRow } from './reader-ledger.ts';
import type { createLookupService } from './reader-lookup-service.ts';

export class ReaderRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const recheckRequest = z.strictObject({ previousDecisionId: z.uuid() });
const requestSchema = z.union([recheckRequest, lookupRequest]);
type LookupRequest = z.infer<typeof lookupRequest>;
type Paragraphs = (documentId: string) => readonly { id: string; text: string }[] | undefined;

const lookupSurface = { practice: 'Practice', chat: 'Talk', tutor: 'Tutor' } as const;
function surfaceLabel(location: LookupRequest | ReaderDecisionRow) {
  return 'source' in location ? lookupSurface[location.source.kind] : 'Reader';
}

function originalRequest(row: ReaderDecisionRow): LookupRequest {
  if ('source' in row) return { source: row.source, ...row.input };
  return { documentId: row.documentId, blockId: row.blockId, endBlockId: row.endBlockId,
    kind: row.input.kind, start: row.input.start, end: row.sourceEnd };
}

function occurrence(request: LookupRequest, paragraphs: Paragraphs) {
  const { kind, start, end } = request;
  if ('source' in request) {
    // Replay the displayed card part or message even after the learner leaves it.
    const input = { kind, start, end, text: request.text };
    const bounds = request.source.kind === 'practice' ? request.source.bounds : undefined;
    if (!validFocus(input, bounds)) throw new ReaderRequestError(400, 'Invalid lookup range.');
    const context = traceContext({ before: input.text.slice(0, start), focus: input.text.slice(start, end), after: input.text.slice(end) });
    return { input, lastBlockStart: 0, source: request.source, location: { source: request.source },
      target: { kind, start, end, text: input.text.slice(start, end), source: request.source, context } };
  }
  const { documentId, blockId, endBlockId = blockId } = request;
  const range = resolveLookupRange(request, paragraphs(documentId));
  if (range.error !== undefined) throw new ReaderRequestError(range.status, range.error);
  return { ...range, source: { documentId, blockId }, location: { documentId, blockId, endBlockId, sourceEnd: end },
    target: { kind, start, end, text: range.input.text.slice(start, range.input.end), blockId, endBlockId } };
}

export function readerWorkflow(ledger: ReturnType<typeof readerLedger>, service: ReturnType<typeof createLookupService>,
  paragraphs: Paragraphs, enqueue: (id: string) => void, activity?: ActivityStore,
  recordPracticeLookup?: (cardId: string, visit?: PracticeVisit) => void,
  messageText?: (source: MessageSource) => string | undefined) {
  function decision(id: string) {
    const row = ledger.get(id);
    if (!row) throw new ReaderRequestError(404, 'Lookup decision not found.');
    return row;
  }

  async function lookup(request: LookupRequest, parent: ReaderDecisionRow | null) {
    const { input, lastBlockStart, source, location, target } = occurrence(request, paragraphs);
    if (parent && (input.text !== parent.input.text || input.end !== parent.input.end)) {
      throw new ReaderRequestError(409, 'This passage has changed. Look up the text again.');
    }
    if ('source' in request && request.source.kind !== 'practice' && messageText?.(request.source) !== input.text)
      throw new ReaderRequestError(409, 'This message is unavailable or has changed.');
    if ('source' in request && request.source.kind === 'practice') {
      if (parent) activity?.followPractice('decision', parent.id);
      else recordPracticeLookup?.(request.source.cardId, request.practiceVisit);
    }
    const startedAt = new Date().toISOString();
    const { canCheckContext, ...result } = await service.lookup(input, source, parent ? {
      checkInContext: true, suggestedSpan: { start: parent.result.start, end: parent.result.end },
    } : {});
    const id = ledger.record({
      ...location, input, result, startedAt, trigger: parent ? 'check_in_context' : 'gesture',
      ...(parent && { previousDecisionId: parent.id }),
      ...(parent && result.answer && { revision: compareAnswers(parent.result, result) }),
    }, id => activity?.link('Dictionary growth', id));
    const match = result.evidence.localSpan;
    activity?.lookupDecision(id, result.evidence, {
      target, lexMatch: match && { ...match, end: match.end - lastBlockStart }, localReason: result.evidence.localReason,
    });
    activityOutcome(result.route);
    enqueue(id);
    if (parent && !result.answer) throw new ReaderRequestError(503, 'Contextual lookup unavailable. Please retry.');
    return { id, start: result.start, end: result.end - lastBlockStart, answer: result.answer, route: result.route, canCheckContext };
  }

  return {
    prepareLookup(payload: unknown) {
      const parsed = requestSchema.parse(payload);
      if ('previousDecisionId' in parsed) {
        const parent = decision(parsed.previousDecisionId);
        if (!parent.result.answer || parent.result.route === 'context') {
          throw new ReaderRequestError(409, 'Only a quick answer can be checked in context.');
        }
        return { label: 'source' in parent ? `Check ${surfaceLabel(parent).toLowerCase()} lookup in context` : 'Check lookup in context',
          run: () => lookup(originalRequest(parent), parent) };
      }
      return { label: surfaceLabel(parsed) + ' lookup', run: () => lookup(parsed, null) };
    },
    prepareFlag(id: string) {
      const row = decision(id);
      if (row.result.route !== 'context' || !row.result.answer) throw new ReaderRequestError(409, 'Only a contextual answer can be marked wrong.');
      return { label: `Flag ${surfaceLabel(row).toLowerCase()} lookup`, run() {
        if ('source' in row && row.source.kind === 'practice') activity?.followPractice('decision', id);
        // A flag may arrive while the original growth pass is running. Its
        // withdrawal has its own cause and must survive a worker restart.
        if (!row.feedback) activity?.link('Dictionary feedback', id);
        ledger.flag(id);
        activityOutcome(row.feedback ? 'Already flagged' : 'Flagged');
        enqueue(id);
        return { id, flagged: true };
      } };
    },
  };
}
