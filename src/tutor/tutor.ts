import { defaultChatModel, defaultTutorModel, partnerInstructions } from './reply-prompts.ts';
import { openWritingEnabled } from '../practice/open-writing.ts';
import { Agent, tool, user, type Tool } from '@openai/agents';
import { agentRun, agentTool, journalRunner, observeStreamEvent } from '../activity/agent-activity.ts';
import { z } from 'zod';
import type { State } from '../journal.ts';
import { chatTurn, partnerTurnLimit, savedView, tutorTurnView } from './history-view.ts';
import type { Cue } from './situations/recall.ts';
import type { ExerciseAction, OpenFormat } from './situations/core.ts';
import type { PhotoExploration } from './situations/photo-explore.ts';
import type { ExternalMoment, ExternalTriage } from './situations/external-triage.ts';
import { tutorReplyStream } from './tutor-reply-stream.ts';
import { screenshotAskInstructions, screenshotGuidance } from './situations/ask.ts';
import { screenshotCaptureInstructions, screenshotCaptureSchema, type CaptureDecision, type CaptureFocus, type CaptureIntent } from './situations/capture.ts';
import type { WordDecision, WordRequest, WordContent } from '../intake/word-intake.ts';
import type { RevealCard } from './situations/reveal.ts';
import { gradedFeedbackCard, gradedFeedbackSchema } from './situations/feedback.ts';
import { materialInstructions, materialPrompt, materialSchema } from './situations/practice.ts';
import type { AlternativeJudgment, AmbiguousCueJudgment, FeedbackCallback, RetryJudgment } from './situations/feedback.ts';
import type { ChatTurn, ChatPoint } from './situations/chat-notice.ts';
import type { Notice, NoticeRequest } from './situations/notice.ts';
import type { ContrastLessonRequest, ContrastLesson } from './situations/contrast-lesson.ts';
import type { CorrectionLessonRequest, CorrectionLesson } from './situations/correction-lesson.ts';
import type { RawBeat } from './situations/teach.ts';
import type { RefreshRequest, RefreshPair } from './situations/refresh.ts';
import type { WordVariantRequest, WordVariantExample } from './situations/word-variant.ts';
import type { TeachRequest } from '../practice/teaching.ts';
import type { AdmissionDecision, AdmissionRequest } from '../intake/admission.ts';
import { instructionsFor, type preparationSteps, promptVersions, situationFor, situations, type Reflection, type SituationName, type TutorAction } from './situations/index.ts';

export type PreparationRetry = {
  step: (typeof preparationSteps)[keyof typeof preparationSteps] | 'firstRecall';
  reason: string;
  // Even a schema-invalid response can be useful to its writer.
  rejectedDraft?: unknown;
};

/** An invalid writer response, distinct from a failed request. */
export class RejectedDraft extends Error {
  draft?: unknown;
  constructor(reason: string, draft?: unknown) {
    super(reason);
    this.draft = draft;
  }
}

export interface TurnContext {
  trigger: 'externalTriage' | 'capture' | 'photoExplore' | 'guidedAsk' | 'ask' | 'miss' | 'reveal' | 'practice' | 'topicPreference' | 'reflect' | 'answer' | 'wordIntake' | 'notice' | 'chatNotice' | 'teach' | 'correctionLesson' | 'contrastLesson' | 'refresh' | 'wordVariant' | 'admit';
  /** Normalized JPEG bytes for the current submission. */
  image?: Buffer;
  earlierImage?: { label: string; bytes: Buffer };
  focus?: CaptureFocus;
  captureTask?: { intent: CaptureIntent; question?: string; response?: string };
  externalMoment?: ExternalMoment;
  captureFollowUp?: { text: string; question: string; previousReply?: string };
  wordIntake?: WordRequest;
  teach?: TeachRequest;
  correctionLesson?: CorrectionLessonRequest;
  contrastLesson?: ContrastLessonRequest;
  refresh?: RefreshRequest;
  preparationRetry?: PreparationRetry;
  wordVariant?: WordVariantRequest;
  reveal?: RevealCard;
  notice?: NoticeRequest;
  chatNotice?: ChatTurn[];
  /** Admission: whether something the learner asked about should also be taught. */
  admission?: AdmissionRequest;
  writer?: { focus: string; earlierTeaching?: string };
  difficulty?: string;
  compareForms?: string[];
  taughtWith?: string[];
  practiceWord?: { title: string } & WordContent;
  message: string;
  surface: string;
  source: string;
  /** Omit the inline window for an ask while keeping tutorHistory available to recall. */
  omitRecentTutorTurns?: boolean;
  /** Recent turns in this reading, leaving the full Tutor history available to recall. */
  readingHistory?: State['tutor'];
  tutorHistory: State['tutor'];
  chatHistory: { role: 'user' | 'assistant'; text: string; source?: string }[];
  saved: State['saved'];
  annotations?: { role: 'user' | 'assistant'; text: string; source: string; quote: string }[];
  reflectionTurns?: { id: string; role: 'user' | 'assistant'; text: string }[];
  topic?: string;
  otherChatHistory?: TurnContext['chatHistory'];
  learnerRequests?: { title: string; detail: string; message: string }[];
  lookupPractice?: () => {
    requests: { title: string; detail: string }[];
    pending: (Cue & { title: string })[];
    active: (Cue & { title: string })[];
  };
  previousPrompts?: string[];
  openWriting?: {
    material: 'fresh' | 'revisited' | 'none';
    readingRole?: 'passage' | 'savedExpression';
    recentPrompts: string[];
    preferences: { description: string; daysAgo: number }[];
  };
  /** The current practice session can reserve a follow-up from this feedback. */
  callbackAvailable?: boolean;
  /** This Daily mix recall can trade its retry for a smaller retrieval. */
  partsAvailable?: boolean;
  /** The target of a missed typed recall whose retry the tutor can reconsider. */
  retryTarget?: string;
  /** Practice generation: the exercise forms this card may take, chosen by its purpose. */
  choiceContrast?: { target: string; confusedForms: string[] };
  exerciseForms?: ('choice' | 'open' | 'recall')[];
  /** Format requested by the side-by-side comparison. In sessions the tutor chooses. */
  requestedOpenFormat?: OpenFormat;
  recentReadings?: string[];
}

// The loose shape any tutor backend may return. Each situation's validator
// accepts only its own fields before the journal applies anything.
export type TutorResult = {
  topicDescription?: string;
  everydayQuestion?: boolean;
  capture?: CaptureDecision;
  imageEvidence?: PhotoExploration['imageEvidence'];
  word?: PhotoExploration['word'] | null;
  suggestion?: string | null;
  externalTriage?: ExternalTriage;
  reply?: string;
  action?: (TutorAction & { exercise?: never }) | ExerciseAction | null;
  wordDecision?: WordDecision | null;
  reflection?: Reflection | null;
  observation?: string | null;
  callback?: FeedbackCallback | null;
  retry?: RetryJudgment | null;
  valid_alternative?: AlternativeJudgment | null;
  ambiguous_cue?: AmbiguousCueJudgment | null;
  /** Feedback on an open answer: whether the reply landed as an apt response. */
  landed?: boolean | null;
  notice?: Notice | null;
  points?: ChatPoint[];
  beats?: RawBeat[] | null;
  correctionLesson?: CorrectionLesson | null;
  contrastLesson?: ContrastLesson | null;
  refresh?: RefreshPair | null;
  wordVariant?: WordVariantExample | null;
  admission?: { decisions: AdmissionDecision[] } | null;
};

const recallInput = z.object({
  query: z
    .string()
    .describe('Exact expression, short phrase, or keyword. Use an empty string for recent records.'),
  from: z.enum(['saved', 'tutor', 'chat', 'annotations']),
});

const recall = tool<typeof recallInput, TurnContext>({
  name: 'recall',
  description:
    'Look up this learner’s journal: tutor exchanges and the tutor’s own observations on attempts and reflections (tutor), casual-chat lines from any conversation (chat), annotations on reading passages or chat lines (annotations), and saved words, notes and readings (saved). Results include their source or speaker. Tutor observations are the tutor’s interpretations, not the learner’s words. Inspect before making claims about prior study.',
  parameters: recallInput,
  execute({ query, from }, runContext, details) {
    return agentTool('recall', details?.toolCall?.callId, () => {
      if (!runContext) throw new Error('Journal context is required for recall');
      const state = runContext.context;
      const needle = query.trim().toLocaleLowerCase();
      // Match only visible evidence. Stop once we have the most recent eight.
      function matches<T, V extends object>(records: T[], view: (record: T) => V) {
        const found: V[] = [];
        for (let i = records.length - 1; i >= 0 && found.length < 8; i--) {
          const row = view(records[i]);
          if (!needle || Object.values(row).some(value =>
            typeof value === 'string' && value.toLocaleLowerCase().includes(needle))) found.push(row);
        }
        return found.reverse();
      }
      switch (from) {
        case 'tutor': return matches(state.tutorHistory, tutorTurnView);
        case 'chat': {
          const conversations = needle ? [...(state.otherChatHistory ?? []), ...state.chatHistory] : state.chatHistory;
          return matches(conversations, chatTurn);
        }
        case 'saved': return matches(state.saved, savedView);
        case 'annotations': return matches(state.annotations ?? [], ({ role, text, source, quote }) =>
          ({ role, text, source, quote }));
      }
    });
  },
});

const statusInput = z.object({});
const lookupPractice = tool<typeof statusInput, TurnContext>({
  name: 'lookup_practice',
  description: 'Check exercises waiting for later, the current session and requests awaiting preparation. Use for questions about practice status.',
  parameters: statusInput,
  execute(_, runContext, details) {
    return agentTool('lookup_practice', details?.toolCall?.callId, () => {
      if (!runContext?.context.lookupPractice) throw new Error('Practice status is unavailable');
      return runContext.context.lookupPractice();
    });
  },
});

const CHAT_MODEL = process.env.JOURNAL_CHAT_MODEL || defaultChatModel;
export const TUTOR_MODEL = process.env.JOURNAL_MODEL || defaultTutorModel;
/**
 * Teaching runs on the model and effort the hosted app's introductions used, which
 * taught well at a fraction of the tutor's cost. JOURNAL_TEACH_MODEL overrides it;
 * JOURNAL_MODEL stays the model for every other situation.
 */
export const TEACH_MODEL = process.env.JOURNAL_TEACH_MODEL || 'gpt-6-luna';
const isTeaching = (name: SituationName) => name === 'teach' || name === 'correctionLesson' || name === 'contrastLesson';
const modelFor = (name: SituationName) =>
  isTeaching(name) ? { model: TEACH_MODEL, modelSettings: { store: false, reasoning: { effort: 'high' as const } } } : { model: TUTOR_MODEL, modelSettings: { store: false } };
type AgentKey = SituationName | 'materialPractice' | 'gradedFeedback' | 'screenshotCapture' | 'screenshotAsk' | 'screenshotGuidedAsk';
const agents = new Map<AgentKey, Agent<TurnContext, z.ZodObject>>();
interface AgentVariant { key: AgentKey; outputType: z.ZodObject; extraInstructions?: string }
function variantFor(name: SituationName, input: TurnContext): AgentVariant {
  if (name === 'practiceGen' && !openWritingEnabled && (input.openWriting || input.requestedOpenFormat || input.exerciseForms?.includes('open')))
    throw new Error('Open writing is disabled for practice');
  if (name === 'practiceGen' && input.openWriting)
    return { key: 'materialPractice', outputType: materialSchema, extraInstructions: materialInstructions };
  if (input.earlierImage && name !== 'ask') throw new Error('Unexpected earlier image for ' + name);
  if (input.image || input.earlierImage) {
    if (name === 'photoExplore') return { key: name, outputType: situations.photoExplore.schema };
    if (name === 'capture')
      return { key: 'screenshotCapture', outputType: screenshotCaptureSchema, extraInstructions: screenshotCaptureInstructions };
    if (name === 'guidedAsk')
      return { key: 'screenshotGuidedAsk', outputType: situations.guidedAsk.schema, extraInstructions: screenshotGuidance };
    if (name === 'ask')
      return { key: 'screenshotAsk', outputType: situations.ask.schema, extraInstructions: screenshotAskInstructions };
    throw new Error('Unexpected screenshot for ' + name);
  }
  if (name === 'feedback' && gradedFeedbackCard(input)) return { key: 'gradedFeedback', outputType: gradedFeedbackSchema };
  return { key: name, outputType: situations[name].schema };
}

function agentFor(name: SituationName, { key, outputType, extraInstructions }: AgentVariant) {
  let agent = agents.get(key);
  if (!agent) {
    const situation: { tools?: Tool<TurnContext>[]; standalone?: boolean } = situations[name];
    agent = new Agent<TurnContext, z.ZodObject>({
      name: situation.standalone ? 'Journal back office' : 'Journal tutor',
      ...modelFor(name),
      tools: name === 'ask' ? [recall, lookupPractice] : situation.tools ?? [recall],
      outputType,
      instructions: instructionsFor(name) + (extraInstructions ? '\n\n' + extraInstructions : ''),
    });
    agents.set(key, agent);
  }
  return agent;
}

function schemaRejection(raw: string | undefined, schema: z.ZodObject) {
  let draft: unknown;
  try { if (raw) draft = JSON.parse(raw); } catch { /* No readable JSON draft. */ }
  if (draft == null) return new RejectedDraft('No readable JSON output');
  const issue = schema.safeParse(draft).error?.issues[0];
  const detail = issue ? ` at ${issue.path.join('.') || 'root'}: ${issue.message}` : '';
  return new RejectedDraft('Output did not match the schema' + detail, draft);
}

function withImages(text: string, { image, earlierImage }: TurnContext) {
  if (!image && !earlierImage) return text;
  const picture = (bytes: Buffer) => ({
    type: 'input_image' as const, image: 'data:image/jpeg;base64,' + bytes.toString('base64'), detail: 'high' as const,
  });
  return [user([
    { type: 'input_text', text },
    ...(earlierImage ? [{ type: 'input_text' as const, text: earlierImage.label }, picture(earlierImage.bytes)] : []),
    ...(earlierImage && image ? [{ type: 'input_text' as const, text: 'Image from the latest message' }] : []),
    ...(image ? [picture(image)] : []),
  ])];
}

/** The same label identifies a dispatch in Model activity and on any card it writes. */
export function situationPrompt(name: SituationName, input: TurnContext) {
  return name === 'practiceGen' && input.openWriting ? materialPrompt : promptVersions[name];
}

/** Runs one tutor situation through the SDK. The caller validates the result. */
export async function runSituation(name: SituationName, input: TurnContext, onReplyText?: (text: string) => void): Promise<TutorResult> {
  const variant = variantFor(name, input);
  const request = situations[name].buildInput(input);
  const text = JSON.stringify(request);
  const messages = withImages(text, input);
  const prompt = situationPrompt(name, input);
  return agentRun(prompt, modelFor(name).model, async () => {
    const agent = agentFor(name, variant);
    const options = {
      context: input,
      maxTurns: name === 'reveal' ? 1 : 5,
      // High-effort teaching can think for a while.
      signal: AbortSignal.timeout(isTeaching(name) ? 120_000 : 60_000),
    };
    if (onReplyText && (name === 'ask' || name === 'guidedAsk')) {
      const stream = tutorReplyStream(onReplyText);
      const result = await journalRunner.run(agent, messages, { ...options, stream: true });
      for await (const event of result) {
        observeStreamEvent(event);
        if (event.type === 'raw_model_stream_event' && event.data.type === 'output_text_delta') stream.append(event.data.delta);
      }
      await result.completed;
      const output = situations[name].schema.parse(result.finalOutput);
      stream.complete(output.reply);
      return output;
    }
    // The SDK checks structured output before returning it. Observe only that
    // failure, leaving refusals and transport errors on the normal error path.
    let invalid: RejectedDraft | undefined;
    const result = await journalRunner.run(agent, messages, {
      ...options,
      errorHandlers: input.writer || input.contrastLesson ? {
        invalidFinalOutput({ runData }) {
          const message = runData.rawResponses.at(-1)?.output.findLast(item => item.type === 'message');
          const raw = message?.type === 'message' && message.role === 'assistant'
            ? message.content.filter(part => part.type === 'output_text').map(part => part.text).join('') : undefined;
          invalid = schemaRejection(raw, variant.outputType);
        },
      } : undefined,
    }).catch(error => { throw invalid ?? error; });
    if (!result.finalOutput) throw new Error('Tutor returned no completed turn');
    return variant.outputType.parse(result.finalOutput);
  });
}

const friend = new Agent({
  name: 'Mandarin conversation',
  model: CHAT_MODEL,
  modelSettings: { store: false },
  instructions: partnerInstructions,
});

export function tutorTurn(input: TurnContext, onReplyText?: (text: string) => void): Promise<TutorResult> {
  return runSituation(situationFor(input.trigger), input, onReplyText);
}

export async function friendTurn(input: TurnContext, onText?: (text: string) => void): Promise<string> {
  return agentRun('Chat partner', CHAT_MODEL, async () => {
    const prompt = withImages(JSON.stringify({
      source: input.source,
      topic: input.topic,
      recentChatTurns: input.chatHistory.slice(-partnerTurnLimit).map(chatTurn),
      message: input.message,
    }), input);
    const options = { maxTurns: 1, signal: AbortSignal.timeout(60_000) };
    let reply;
    if (onText) {
      const result = await journalRunner.run(friend, prompt, { ...options, stream: true });
      for await (const event of result) {
        observeStreamEvent(event);
        if (event.type === 'raw_model_stream_event' && event.data.type === 'output_text_delta') onText(event.data.delta);
      }
      await result.completed;
      reply = result.finalOutput;
    } else {
      reply = (await journalRunner.run(friend, prompt, options)).finalOutput;
    }
    if (!reply?.trim()) throw new Error('Conversation partner returned no reply');
    return reply;
  });
}
