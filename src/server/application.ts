import { contentPath, contentResponse, imageBytes } from './content.ts';
import { practiceInterval } from '../practice/practice-time.ts';
import { displayInput } from '../practice/teaching-events.ts';
import { randomUUID } from 'node:crypto';
import { openLocal } from '../storage/unit.ts';
import { diagnostics } from './diagnostics.ts';
import { createActivity } from '../activity/activity.ts';
import { ImportPreview } from '../reading/import-validation.ts';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { assetFor, operatorOnly } from './assets.ts';
import type { JournalStorage } from '../storage/journal-storage.ts';
import type { ImageStore } from '../storage/attachments.ts';
import { ImportError } from '../reading/article.ts';
import { ReadingConflict } from '../reading/reading.ts';
import { ZodError, z } from 'zod';
import { actionSchema, engine, isQuickPracticeAction, JournalConflict, openJournal } from '../journal.ts';
import { extensionAuthorized, extensionImport, extensionImportPath } from '../reading/extension-import.ts';
import { jsonBodyLimit, jsonTooLarge } from './http-response.ts';
import { learningMomentPath, learningMomentRequest } from '../tutor/external-learning-moment.ts';
import { createLookupService } from '../reading/reader-lookup-service.ts';
import { dictionaryPage } from '../reading/reader-catalog-report.ts';
import { openReaderCatalog } from '../reading/reader-catalog.ts';
import type { LanguageRelease } from '../reading/reader-language.ts';
import { startReaderGrowth } from '../reading/reader-growth-queue.ts';
import { readerWorkflow, ReaderRequestError } from '../reading/reader-workflow.ts';
import { lookupShownRequest } from '../reading/reader-lookup-input.ts';
import { feedbackRequest, readerLedger } from '../reading/reader-ledger.ts';
import { devNoteInput, devNotes } from './dev-notes.ts';
import { AttachmentError, maxAttachmentBytes, readJpeg, saveJpeg } from '../storage/attachments.ts';
import { captureGuideRequest, guideCapture } from '../intake/capture-guide.ts';

export function createApplication(storage: JournalStorage, release: LanguageRelease,
  developer: boolean, fixturePracticeExamples = false) {
  const connection = () => typeof storage === 'string' ? openLocal(storage) : storage.db;
  const activity = createActivity(connection());
  const notes = developer ? devNotes(connection()) : undefined;
  const catalog = openReaderCatalog(storage, release);
  catalog.snapshot();
  const lookups = createLookupService({ release, catalogSnapshot: catalog.snapshot, fixturePracticeExamples });
  const ledger = readerLedger(storage);
  const growth = startReaderGrowth(ledger, catalog, activity);
  const journal = openJournal(storage, undefined, activity, lookups.recallLexicon, lookups.practiceReadings, { catalog, growth });
  const reader = readerWorkflow(ledger, lookups, journal.readingParagraphs, growth,
    activity, journal.recordPracticeLookup, journal.messageText);
  const imageRoutes: { url: string; directory: ImageStore }[] = [
    { url: '/api/attachments', directory: typeof storage === 'string' ? storage + '.attachments' : { db: storage.db, kind: 'attachment' } },
  ];
  if (notes) imageRoutes.push({ url: '/api/dev-notes/screenshots',
    directory: typeof storage === 'string' ? storage + '.dev-notes' : { db: storage.db, kind: 'developer' } });
  return { storage, journal, growth, notes, reader, activity, catalog, imageRoutes };
}

export type JournalRequest = {
  method?: string; url?: string; headers: IncomingHttpHeaders; requestStarted: number;
  read: (limit: number, message: string) => Promise<Buffer>;
};
export type JournalReply = {
  headersSent: boolean;
  flushHeaders(): void;
  writeHead(status: number, headers?: Record<string, string | number>): void;
  setHeader(name: string, value: string | number): void;
  json(status: number, value: unknown): Promise<void>;
  end(data?: Buffer | string): void;
  line(event: object): void;
};

const actionLabels: Record<Exclude<z.infer<typeof actionSchema>['type'], 'answer' | 'readingPosition' | 'saveReading'>, string> = {
  photoReply: 'Ask about photo', retryPhoto: 'Retry photo', photoLink: 'Link word and photo', photoSeen: 'Return to photo',
  capture: 'Home capture', tutor: 'Ask the tutor', chat: 'Send chat message', reflect: 'Reflect on chat',
  externalLearningMoment: 'Save tutoring moment from ChatGPT', retryExternalTriage: 'Retry external tutor review',
  practice: 'Prepare practice', wrapPractice: 'Wrap up practice', next: 'Next practice card',
  reveal: 'Reveal practice answer', refreshChoice: 'Choose refresh help', skipExercise: 'Skip exercise', skipForToday: 'Skip practice expression',
  contrastFeedback: 'Respond to contrast lesson',
  withdrawAdmission: 'Remove expression from practice', undoAdmissionWithdrawal: 'Undo practice removal',
  newThread: 'Start chat', selectThread: 'Open chat', closeQuickChat: 'Close chat', importReading: 'Import reading',
  importPdf: 'Import PDF', captureReading: 'Save passage', capturePractice: 'Save from practice',
  captureMessage: 'Save from a conversation',
  annotate: 'Annotate reading', annotationPost: 'Post margin note',
  addWord: 'Add word', switchWordSense: 'Switch word sense',
  timeZone: 'Set learning time zone', flagExercise: 'Flag practice exercise',
  lessOfThisTopic: 'Less of this topic',
  clarifyWord: 'Clarify word', retryWord: 'Retry word preparation',
  organizeReadings: 'Organize readings',
};

export class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function readBody(req: IncomingMessage, limit: number, tooLarge: string) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.from(part);
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new RequestError(413, tooLarge);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function body(req: JournalRequest, renderedImport = false) {
  const bytes = await req.read(jsonBodyLimit, jsonTooLarge);
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString());
  } catch {
    throw new RequestError(400, 'Invalid JSON.');
  }
  const readingImport = value && typeof value === 'object' && 'type' in value && (
    (value.type === 'importReading' && 'pastedText' in value && typeof value.pastedText === 'string') ||
    (value.type === 'importPdf' && 'paragraphs' in value && Array.isArray(value.paragraphs))
  );
  if (bytes.length > 100_000 && !readingImport && !renderedImport) {
    throw new RequestError(413, 'Message too large.');
  }
  return value;
}

const historyParams = z.strictObject({
  after: z.string().optional(), through: z.string().optional(), open: z.string().optional(),
  save: z.string().optional(), locate: z.string().optional(), undated: z.literal('1').optional(),
  photo: z.string().min(1).optional(), invite: z.string().min(1).optional(),
  note: z.string().min(1).optional(), committed: z.string().min(1).optional(),
  progress: z.string().regex(/^\d+$/).optional(), revision: z.string().regex(/^\d+$/).optional(),
  watch: z.string().regex(/^(?:\d+(?:,\d+)*)?$/).optional(),
  turns: z.string().regex(/^\d+$/).optional(), words: z.string().regex(/^\d+$/).optional(),
});

function deviceZone(req: JournalRequest) {
  const zone = req.headers['x-journal-zone'];
  if (zone === undefined) return;
  if (typeof zone === 'string' && zone.length <= 100) {
    try { return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone; }
    catch { /* Invalid IANA name. */ }
  }
  throw new RequestError(400, 'Invalid time zone.');
}

export async function handle(app: ReturnType<typeof createApplication>, req: JournalRequest, res: JournalReply,
  local?: { requestOrigins: ReadonlyMap<string, string>; port: number }) {
  const { storage, notes, journal, activity, catalog, reader, imageRoutes } = app;
  const { requestStarted } = req;
  const { json, line } = res;
  const fail = async (status: number, payload: { error: string; canPaste?: boolean; preview?: unknown }) => {
    if (res.headersSent) {
      line({ type: 'error', status, error: payload.error });
      res.end();
    } else await json(status, payload);
  };
  try {
    const route = req.url?.split('?')[0] ?? '';
    const intake = req.method === 'POST' && req.url === learningMomentPath;
    const extension = req.method === 'POST' && req.url === extensionImportPath;
    if (typeof storage === 'string') {
      if (!local) throw new Error('Missing local access configuration');
      const { requestOrigins, port } = local;
      const origin = requestOrigins.get(req.headers.host ?? '');
      if (!origin) throw new RequestError(403, 'Unexpected request host.');
      const direct = origin === `http://127.0.0.1:${port}` && req.headers.origin === undefined &&
        !Object.keys(req.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'));
      if (req.method === 'GET' && req.url?.startsWith('/api/diagnostics/')) {
        if (!direct) throw new RequestError(403, 'Diagnostics require a direct loopback request.');
        const reply = diagnostics(storage, req.url);
        await json(reply.status, reply.body);
        return;
      }
      if (intake && !direct) throw new RequestError(403, 'Tutor intake requires a direct loopback request.');
      if (extension) {
        if (!extensionAuthorized(req.headers.origin, req.headers.authorization))
          throw new RequestError(403, 'Extension import denied. Check the pairing token.');
      } else if (req.headers.origin !== undefined && req.headers.origin !== origin)
        throw new RequestError(403, 'Unexpected request origin.');
      const asset = req.method === 'GET' && await assetFor(route, !!notes);
      if (asset) {
        res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        res.end(asset.bytes);
        return;
      }
    } else if (operatorOnly(route) && !notes) throw new RequestError(404, 'Page not found.');
    // Hosted requests reach these two paths only through web's connection check.
    if (extension) {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        throw new RequestError(415, 'Expected JSON.');
      const input = extensionImport.safeParse(await body(req, true));
      if (!input.success) throw new RequestError(400, 'Expected a source URL, a title and reading paragraphs.');
      await activity.action('Import reading from Chrome', randomUUID(), async () => {
        await json(200, await journal.importFromExtension(input.data));
      });
      return;
    }
    if (intake) {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        throw new RequestError(415, 'Expected JSON.');
      const moment = learningMomentRequest.parse(await body(req));
      await activity.action(actionLabels.externalLearningMoment, moment.id, async () => {
        await journal.actHome({ type: 'externalLearningMoment', ...moment });
      });
      await json(200, { id: moment.id });
      return;
    }
    if (notes && route === '/api/dev-notes') {
      if (req.method === 'GET') {
        const after = new URL(req.url!, 'http://localhost').searchParams.get('after') ?? '0';
        if (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after)))
          throw new RequestError(400, 'Invalid developer note cursor.');
        await json(200, notes.after(Number(after)));
        return;
      }
      if (req.method === 'POST') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json')
          throw new RequestError(415, 'Expected JSON.');
        const input = devNoteInput.safeParse(await body(req));
        if (!input.success || (typeof storage !== 'string' && !input.data.clientId))
          throw new RequestError(400, 'Invalid developer note.');
        await json(201, notes.save(input.data));
        return;
      }
    }
    const imageRoute = imageRoutes.find(({ url }) => route === url || route.startsWith(url + '/'));
    if (imageRoute && req.method === 'POST' && req.url === imageRoute.url) {
      if (req.headers['content-type']?.split(';')[0] !== 'image/jpeg')
        throw new RequestError(415, 'Expected a JPEG screenshot.');
      const bytes = await req.read(maxAttachmentBytes, 'Screenshot exceeds 1 MiB.');
      await json(200, { attachmentId: saveJpeg(imageRoute.directory, bytes) });
      return;
    }
    if (req.method === 'GET' && contentPath(route)) {
      const {status,body:value} = await contentResponse({
        thread:async id => journal.getThread(id),
        paragraphs:async id => journal.readingParagraphs(id),
        image:async (_,id) => imageRoute ? readJpeg(imageRoute.directory,id) : undefined,
      },req.url!,!!notes);
      if (!Buffer.isBuffer(value)) return json(status,value);
      const bytes = await imageBytes(req.url!, value);
      if (!bytes) return json(404, { error: 'Screenshot unavailable.' });
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(bytes);
      return;
    }
    if (req.method === 'GET' && req.url?.split('?')[0] === '/operator/dictionary') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const page = dictionaryPage(storage, params, catalog);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
      res.end(page);
      return;
    }
    if (req.method === 'GET' && req.url?.split('?')[0] === '/api/operator/activity') {
      const hours = Number(new URL(req.url, 'http://localhost').searchParams.get('hours') ?? 24);
      if (![1, 24, 168].includes(hours)) throw new RequestError(400, 'Choose a 1, 24 or 168 hour window.');
      await json(200, { ...activity.report(hours), catalog: { release: catalog.release, ...catalog.summary() } });
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/api/operator/activity/session/')) {
      const actions = activity.sessionActions(req.url.slice('/api/operator/activity/session/'.length));
      if (!actions.length) throw new RequestError(404, 'Practice session not found.');
      await json(200, { actions });
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/api/operator/activity/')) {
      const trace = activity.trace(req.url.slice('/api/operator/activity/'.length));
      if (!trace) throw new RequestError(404, 'Activity not found.');
      await json(200, trace);
      return;
    }
    if (req.method === 'GET' && req.url?.split('?')[0] === '/api/practice/attempt') {
      const id = new URL(req.url, 'http://localhost').searchParams.get('attemptId');
      if (!id) throw new RequestError(400, 'An attempt ID is required.');
      const detail = journal.getAttempt(id);
      if (!detail) throw new RequestError(404, 'This practice answer could not be found.');
      await json(200, detail);
      return;
    }
    if (req.method === 'GET' && req.url?.split('?')[0] === '/api/practice') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const committed = params.get('committed');
      if (committed !== null) {
        if (!committed || params.size !== 1) throw new RequestError(400, 'Expected one action ID.');
        await json(200, { committed: await journal.hasReceipt(committed) });
        return;
      }
      const revision = params.get('revision');
      if (revision !== null && (!/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))))
        throw new RequestError(400, 'Invalid practice revision.');
      const view = journal.getPractice(revision === null ? undefined : Number(revision), params.get('attemptId') ?? undefined);
      if (view === null) {
        res.writeHead(304, { 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' });
        res.end();
      }
      else await json(200, view);
      return;
    }
    if (req.method === 'GET' && route === '/api/history') {
      const query = historyParams.parse(Object.fromEntries(new URL(req.url!, 'http://localhost').searchParams));
      const page = journal.getHistory({ ...query, zone: deviceZone(req) });
      if (page === null) {
        res.writeHead(304, { 'Cache-Control': 'no-store' });
        res.end();
      } else await json(200, page);
      return;
    }
    if (req.method === 'GET' && (req.url === '/api/state' || req.url === '/api/state?view=attempt')) {
      const state = journal.getHome(deviceZone(req), req.url !== '/api/state');
      res.setHeader('X-Journal-Time', Date.now());
      await json(200, state);
      return;
    }
    if (req.method === 'POST' && ['/api/practice/time','/api/display','/api/reader-lookup','/api/reader-lookup/feedback','/api/reader-lookup/shown','/api/capture-guide','/api/action'].includes(req.url ?? '')) {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        throw new RequestError(415, 'Expected JSON.');
      const payload = await body(req);
      if (req.url === '/api/practice/time') {
        journal.recordPracticeTime(practiceInterval.parse(payload));
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === '/api/display') {
        journal.confirmDisplay(displayInput.parse(payload));
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === '/api/capture-guide') {
        const input = captureGuideRequest.parse(payload);
        await activity.action('Suggest Home actions', randomUUID(), async () => {
          await json(200, await guideCapture(input, engine.mode, storage));
        }, requestStarted);
        return;
      }
      if (req.url === '/api/reader-lookup/shown') {
        const { id, clientMs } = lookupShownRequest.parse(payload);
        activity.lookupShown(id, clientMs);
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === '/api/reader-lookup/feedback') {
        const { id } = feedbackRequest.parse(payload);
        const flag = reader.prepareFlag(id);
        await activity.action(flag.label, id, async () => {
          const result = flag.run();
          journal.lookupFlagged();
          return json(200, result);
        });
        return;
      }
      if (req.url === '/api/reader-lookup') {
        const lookup = reader.prepareLookup(payload);
        await activity.lookupAction(lookup.label, async () => json(200, await lookup.run()), requestStarted);
        return;
      }
      const action = actionSchema.parse(payload);
      if (action.type === 'externalLearningMoment') throw new RequestError(403, 'Use the tutor intake endpoint.');
      // The action body stays identical on retries. Apply the latest interval
      // before the action advances the deck or ends the session.
      const interval = req.headers['x-practice-interval'];
      if (typeof interval === 'string') {
        let report: unknown;
        try { report = JSON.parse(interval); }
        catch { throw new RequestError(400, 'Invalid practice interval.'); }
        journal.recordPracticeTime(practiceInterval.parse(report));
      }
      // The journal opens an answer activity only once the submission goes to grading.
      if (action.type === 'answer') {
        await json(200, await journal.actPractice(action));
        return;
      }
      if (action.type === 'readingPosition' || action.type === 'saveReading') {
        await json(200, await journal.actHome(action, deviceZone(req)));
        return;
      }
      await activity.action(actionLabels[action.type], action.id, async () => {
        const conversation = action.type === 'chat' || (action.type === 'tutor' && !action.wordReplyTo && !action.captureQuestionId);
        if (conversation && req.headers.accept?.split(',').some(type => type.trim() === 'application/x-ndjson')) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
          res.flushHeaders();
          const state = await journal.actHome(action, deviceZone(req), text => line({ type: 'delta', text }));
          line({ type: 'done', state });
          res.end();
        } else if (isQuickPracticeAction(action)) {
          await json(200, await journal.actPractice(action));
        } else await json(200, await journal.actHome(action, deviceZone(req)));
      });
      return;
    }
    throw new RequestError(404, 'Page not found.');
  } catch (err) {
    if (err instanceof ImportError) await fail(err.status, {
      error: err.message,
      canPaste: err.canPaste,
      preview: err instanceof ImportPreview ? err.preview : undefined,
    });
    else if (err instanceof RequestError || err instanceof ReaderRequestError || err instanceof AttachmentError) await fail(err.status, { error: err.message });
    else if (err instanceof JournalConflict || err instanceof ReadingConflict)
      await fail(409, { error: err.message });
    else if (err instanceof ZodError) await fail(400, { error: 'Invalid journal action.' });
    else await fail(502, { error: 'The journal could not finish this turn. Please retry.' });
  }
}
