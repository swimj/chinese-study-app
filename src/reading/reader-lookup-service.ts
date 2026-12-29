import { catalogReading } from '../practice/practice-reading.ts';
import { demoPracticeLookup } from '../tools/demo-practice-lookup.ts';
import { activityStep } from '../activity/activity.ts';
import { prepareProviderCall } from '../server/provider-dispatch.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { runModel } from '../../lookup-experiment/models.ts';
import type { DecisionPresentation } from '../../lookup-experiment/decision-questions.ts';
import { readProviderMetadata } from '../activity/provider-metadata.ts';
import { characterLookup, passageLookups } from '../../public/reader-lookup.js';
import { createReaderCatalog, type ReaderSense } from './reader-catalog.ts';
import { openSeedRelease, type LanguageRelease } from './reader-language.ts';
import type { RecallLexicon } from '../practice/recall-typo.ts';
import { loadDictionary, lookupLocal, withCatalogForms, type LookupInput, type LookupAnswer } from './reader-dictionary.ts';
import { insideBounds, type TextLookupSource } from './reader-lookup-input.ts';
import { LookupModelError, type Trace } from './reader-model.ts';
import { decideReaderCard, readerDecisionPolicy, type ReaderCardCall } from './reader-decision.ts';

const dictionarySample = fileURLToPath(new URL('../../lookup-experiment/reader-dictionary.sample.u8', import.meta.url));
const catalogFile = new URL('../../lookup-experiment/sense-catalog.sample.json', import.meta.url);
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

const routerPrompt = z.object({ messages: z.array(z.object({ role: z.string(), content: z.string() })) });
const usage = z.object({ usage: z.object({
  prompt_tokens: z.number().optional(), completion_tokens: z.number().optional(), cost: z.number().optional(),
  input_tokens: z.number().optional(), output_tokens: z.number().optional(),
}) });

function modelEvidence(trace: Trace, outcome: 'answered' | 'error', saveMs: number) {
  const prompt = trace.provider === 'openai' ? trace.request.instructions :
    routerPrompt.parse(trace.request).messages.find(message => message.role === 'system')?.content;
  if (typeof prompt !== 'string') throw new Error('Missing reader prompt in invocation trace');
  const parsed = usage.safeParse(trace.raw);
  const counts = parsed.success ? parsed.data.usage : undefined;
  return { stage: 'context' as const, outcome, provider: trace.provider, model: trace.model, saveMs, elapsedMs: trace.elapsedMs,
    ...readProviderMetadata(trace.provider, trace.raw),
    promptSha256: sha256(prompt), inputTokens: counts?.input_tokens ?? counts?.prompt_tokens ?? null,
    outputTokens: counts?.output_tokens ?? counts?.completion_tokens ?? null, costUsd: counts?.cost ?? null,
    error: trace instanceof LookupModelError ? trace.message.slice(0, 500) : null };
}

export type LookupSource = { documentId: string; blockId: string } | TextLookupSource;
type Route = 'catalog' | 'dictionary' | 'context' | 'authored' | 'unavailable';
const contextModelLabel = (model: string) =>
  model === 'gpt-6.1-terra' ? 'Terra' : model === 'gpt-6.2-sol' ? 'Sol' : model;

function authoredFallback(input: LookupInput, source?: LookupSource) {
  if (!source || !('documentId' in source)) return;
  for (const entry of passageLookups(source.documentId, source.blockId, input.text)) {
    const { startOffset, endOffset } = entry.anchor;
    if (input.start < startOffset || input.end > endOffset) continue;
    if (input.kind === 'tap' || (input.start === startOffset && input.end === endOffset)) return entry;
    const piece = characterLookup(entry, input.start - startOffset);
    if (piece?.anchor.endOffset === input.end) return piece;
  }
}

type CatalogSnapshot = {
  hash: string;
  forms: Iterable<string>;
  sensesFor(form: string): readonly ReaderSense[];
};

type LookupOptions = {
  checkInContext?: boolean;
  suggestedSpan?: { start: number; end: number };
};

type ServiceOptions = {
  fixturePracticeExamples?: boolean;
  dictionaryPath?: string; decisionEnabled?: boolean; contextEnabled?: boolean;
  context?: typeof runModel;
  decisionPresentation?: DecisionPresentation;
} & ({ release: LanguageRelease; catalogSnapshot: () => CatalogSnapshot } |
     { release?: undefined; catalogSnapshot?: () => CatalogSnapshot });

function seedCatalogSnapshot() {
  const catalog = createReaderCatalog(JSON.parse(readFileSync(catalogFile, 'utf8')));
  return () => catalog;
}

function seedDictionary(path: string) {
  return { dictionary: loadDictionary(path), sources: { dictionarySource: path === dictionarySample ? 'sample' : 'configured',
    dictionarySha256: sha256(readFileSync(path)) } };
}

export function createLookupService(options: ServiceOptions = {}) {
  // Standalone experiments supply their own seed/pilot snapshot. The server
  // passes the same startup release to the journal catalog and the matcher.
  const release = options.release ?? openSeedRelease();
  const { dictionary, sources } = release.generated
    ? { dictionary: release.generated.dictionary, sources: { dictionarySource: 'lex', dictionarySha256: release.generated.lexDigest } }
    : seedDictionary(options.dictionaryPath ?? process.env.LOOKUP_DICTIONARY ?? dictionarySample);
  const catalogSnapshot = options.catalogSnapshot ?? seedCatalogSnapshot();
  let indexedCatalogHash: string | undefined;
  let lexicon = dictionary;
  const demo = process.env.JOURNAL_DEMO === '1';
  const decisionEnabled = !demo && (options.decisionEnabled ?? Boolean(process.env.OPENROUTER_API_KEY));
  const contextEnabled = !demo && (options.contextEnabled ?? Boolean(process.env.OPENAI_API_KEY));
  const context = options.context ?? runModel;

  function dictionaryFor(catalog: CatalogSnapshot) {
    if (indexedCatalogHash !== catalog.hash) {
      lexicon = withCatalogForms(dictionary, catalog.forms);
      indexedCatalogHash = catalog.hash;
    }
    return lexicon;
  }

  function recallLexicon(): RecallLexicon {
    const catalog = catalogSnapshot();
    const { hasForm, maxLength } = dictionaryFor(catalog);
    return {
      hasForm, maxLength,
      // Absence from the seed excerpt says little about whether a word exists.
      checkNonWord: !!release.generated,
      readingsFor(form) {
        return [...catalog.sensesFor(form).map(s => s.pinyin),
          ...(dictionary.byForm.get(form) ?? []).map(entry => entry.toneMarkedPinyin)];
      },
    };
  }

  async function lookup(input: LookupInput, source?: LookupSource, request: LookupOptions = {}) {
    const started = performance.now();
    const catalog = catalogSnapshot();
    const currentDictionary = dictionaryFor(catalog);
    const dictionaryStarted = performance.now();
    const bounds = source && 'kind' in source && source.kind === 'practice' ? source.bounds : undefined;
    // Segment only the eligible text, then restore the original sentence and offsets for sense selection.
    const localInput = bounds ? { ...input, text: input.text.slice(bounds.start, bounds.end),
      start: input.start - bounds.start, end: input.end - bounds.start } : input;
    const local = lookupLocal(currentDictionary, localInput, { checkSelectionBoundary: false });
    const dictionaryFinished = performance.now();
    const occurrence = bounds && local.occurrence
      ? { text: input.text, start: local.occurrence.start + bounds.start, end: local.occurrence.end + bounds.start }
      : local.occurrence;
    const localSpan = occurrence ? { start: occurrence.start, end: occurrence.end,
      form: input.text.slice(occurrence.start, occurrence.end) } : null;
    const form = localSpan?.form;
    const candidates = form ? catalog.sensesFor(form) : [];
    const dictionaryMs = dictionaryFinished - dictionaryStarted;
    const catalogMs = (dictionaryStarted - started) + (performance.now() - dictionaryFinished);
    let decisionStep: string | undefined;
    const steps: string[] = [];
    const calls: (ReaderCardCall | ReturnType<typeof modelEvidence>)[] = [];
    const suggestion = input.kind === 'tap' ? request.suggestedSpan ?? occurrence : undefined;
    if (suggestion && (!Number.isInteger(suggestion.start) || !Number.isInteger(suggestion.end) ||
        suggestion.start < 0 || suggestion.start > input.start || suggestion.end < input.end || suggestion.end > input.text.length)) {
      throw new RangeError('Suggested span must contain the original tap');
    }
    const contextSuggestion = suggestion ? { start: suggestion.start, end: suggestion.end,
      form: input.text.slice(suggestion.start, suggestion.end) } : null;
    const evidence = { policyVersion: readerDecisionPolicy.version, release: release.identity, ...sources, catalogSha256: catalog.hash, localReason: local.reason,
      contextSuggestion,
      localSpan,
      candidates, selectedSenseId: null as string | null, steps, calls };
    const finish = (route: Route, latencyRoute: string, start: number, end: number, answer: LookupAnswer | null,
      canCheckContext = Boolean(answer && route !== 'context' && contextEnabled)) => ({
      route, start, end, answer, canCheckContext, evidence: { ...evidence, elapsedMs: Math.round(performance.now() - started),
        latency: { route: latencyRoute, dictionaryMs, catalogMs } },
    });
    // Use a clear gloss from the legacy dictionary only when this form has no catalog senses.
    const cards = !candidates.length && local.answer
      ? [{ pinyin: local.answer.pinyin, label: local.answer.gloss }]
      : candidates;
    let routeToContext: string;
    if (request.checkInContext) {
      steps.push('check-in-context');
      routeToContext = 'Check in context';
    } else if (occurrence && form && cards.length) {
      if (decisionEnabled) {
        const decision = await decideReaderCard(occurrence, cards, options.decisionPresentation);
        decisionStep = decision.stepId;
        calls.push(decision.call);
        steps.push('decision-' + decision.call.outcome);
        if (decision.accepted) {
          const { senseId, pinyin, label } = decision.accepted;
          evidence.selectedSenseId = senseId ?? null;
          const route = senseId ? 'catalog' : 'dictionary';
          return finish(route, 'Decision → ' + (senseId ? 'Catalog' : 'Dictionary'), occurrence.start, occurrence.end,
            { span: form, pinyin, gloss: label });
        }
        routeToContext = 'Decision ' + decision.call.outcome.replaceAll('-', ' ');
      } else {
        steps.push('decision-offline');
        routeToContext = 'Decision offline';
      }
    } else {
      steps.push(occurrence ? 'no-catalog-senses' : 'no-agreed-dictionary-entry');
      routeToContext = 'No senses';
    }

    let contextFailure: string;
    if (contextEnabled) {
      const { send, saveMs } = await prepareProviderCall('lookup');
      try {
        const trace = await activityStep('run', 'Explain in context', () => context('context', input, contextSuggestion?.form, send),
          { dependsOn: decisionStep ? [decisionStep] : [] });
        const start = input.text.lastIndexOf(trace.answer.span, input.start);
        const end = start + trace.answer.span.length;
        if (start < 0 || end < input.end || (input.kind === 'selection' && (start !== input.start || end !== input.end))) {
          throw new Error('Context response does not cover the original lookup');
        }
        calls.push(modelEvidence(trace, 'answered', saveMs));
        if (bounds && !insideBounds(bounds, { start, end })) {
          steps.push('context-crosses-practice-target');
          return finish('unavailable', `${routeToContext} → ${contextModelLabel(trace.model)} → Unavailable`, input.start, input.end, null);
        }
        steps.push('contextual-gloss');
        return finish('context', `${routeToContext} → ${contextModelLabel(trace.model)}`, start, end, trace.answer);
      } catch (error) {
        if (!(error instanceof LookupModelError)) throw error;
        calls.push(modelEvidence(error, 'error', saveMs));
        steps.push('context-error');
        contextFailure = `${contextModelLabel(error.model)} error`;
      }
    } else {
      steps.push('context-offline');
      contextFailure = 'Context offline';
    }

    const fallbackRoute = `${routeToContext} → ${contextFailure}`;
    if (options.fixturePracticeExamples && !contextEnabled && !decisionEnabled && source && 'cardId' in source) {
      const recheck = Boolean(request.checkInContext);
      const example = demoPracticeLookup(input, recheck);
      if (example && (!bounds || insideBounds(bounds, example))) {
        steps.push(recheck ? 'fixture-context-example' : 'fixture-quick-example');
        return finish(recheck ? 'context' : 'authored', 'Offline practice example', example.start, example.end, example.answer, !recheck);
      }
    }
    if (request.checkInContext) return finish('unavailable', `${fallbackRoute} → Unavailable`, input.start, input.end, null);
    // The offline demo has passage-authored examples. A failed card decision in the pilot
    // must never substitute a quick answer after the contextual path fails.
    const authored = (demo || !cards.length) && authoredFallback(input, source);
    if (authored) {
      steps.push('authored-occurrence');
      return finish('authored', `${fallbackRoute} → Authored fallback`, authored.anchor.startOffset, authored.anchor.endOffset, {
        span: authored.anchor.quote, pinyin: authored.pinyin, gloss: authored.gloss,
      });
    }
    return finish('unavailable', `${fallbackRoute} → Unavailable`, occurrence?.start ?? input.start, occurrence?.end ?? input.end, null);
  }
  function practiceReadings() {
    const catalog = catalogSnapshot();
    const dictionary = dictionaryFor(catalog);
    return (form: string) => catalogReading(form, catalog.sensesFor, dictionary);
  }
  return { lookup, contextEnabled, recallLexicon, practiceReadings };
}

export type ReaderLookupDecision = Awaited<ReturnType<ReturnType<typeof createLookupService>['lookup']>>;
