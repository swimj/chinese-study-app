import { practiceInterval } from './practice-time.ts';
import { displayInput } from './teaching-events.ts';
import { journalResponse } from './http-response.ts';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { diagnostics } from './diagnostics.ts';
import { createActivity } from './activity.ts';
import { ImportPreview } from './import-validation.ts';
import { createServer, type IncomingMessage } from 'node:http';
import { mkdirSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImportError } from './article.ts';
import { ReadingConflict } from './reading.ts';
import { ZodError, type z } from 'zod';
import { actionSchema, engine, isQuickPracticeAction, JournalConflict, openJournal } from './journal.ts';
import { buildFixture } from './fixture.ts';
import { resolveStorage } from './storage.ts';
import { journalRequestOrigins } from './tailnet-access.ts';
import { extensionAuthorized, extensionImport } from './extension-import.ts';
import { learningMomentRequest } from './external-learning-moment.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { dictionaryPage } from './reader-catalog-report.ts';
import { openReaderCatalog } from './reader-catalog.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { startReaderGrowth } from './reader-growth-queue.ts';
import { readerWorkflow, ReaderRequestError } from './reader-workflow.ts';
import { lookupShownRequest } from './reader-lookup-input.ts';
import { feedbackRequest, readerLedger } from './reader-ledger.ts';
import { devNoteInput, devNotes } from './dev-notes.ts';
import { AttachmentError, maxAttachmentBytes, readJpeg, saveJpeg } from './attachments.ts';
import { captureGuideRequest, guideCapture } from './capture-guide.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const release = openLanguageRelease();
let resolved;
try {
  resolved = await resolveStorage({ checkout: dir });
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
const storage = resolved.path;
mkdirSync(dirname(storage), { recursive: true });
if (resolved.profile === 'fixture' && resolved.fresh) await buildFixture(storage);
const activity = createActivity(new DatabaseSync(storage));
const notes = process.env.JOURNAL_DEV_NOTES === '1' ? devNotes(new DatabaseSync(storage)) : undefined;
const catalog = openReaderCatalog(storage, release);
catalog.snapshot();
// Browser fixtures use a temporary database and explicitly select the offline fixture examples.
const fixturePracticeExamples = resolved.profile === 'fixture' ||
  (resolved.profile === 'custom' && process.env.JOURNAL_PROFILE === 'fixture' && process.env.JOURNAL_DEMO === '1');
const lookups = createLookupService({ release, catalogSnapshot: catalog.snapshot, fixturePracticeExamples });
const journal = openJournal(storage, undefined, activity, lookups.recallLexicon, lookups.practiceReadings);
const ledger = readerLedger(storage);
const reader = readerWorkflow(ledger, lookups, journal.readingParagraphs, startReaderGrowth(ledger, catalog, activity),
  activity, journal.recordPracticeLookup);
const defaultPorts = { live: 4317, copy: 4319, fixture: 4320, custom: 4320 } as const;
const port = Number(process.env.JOURNAL_PORT || defaultPorts[resolved.profile]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('JOURNAL_PORT must be between 1 and 65535.');
const requestOrigins = await journalRequestOrigins(resolved.profile, port);
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/operator/activity', ['model-activity.html', 'text/html']],
  ['/preparation-story.js', ['preparation-story.js', 'text/javascript']],
  ['/model-activity.js', ['model-activity.js', 'text/javascript']],
  ['/model-activity.css', ['model-activity.css', 'text/css']],
  ['/display.js', ['display.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/journal.css', ['journal.css', 'text/css']],
  ['/composers.js', ['composers.js', 'text/javascript']],
  ['/practice-clock.js', ['practice-clock.js', 'text/javascript']],
  ['/practice-form-actions.js', ['practice-form-actions.js', 'text/javascript']],
  ['/turn-progress.js', ['turn-progress.js', 'text/javascript']],
  ['/chat-rail.js', ['chat-rail.js', 'text/javascript']],
  ['/chat-rail.css', ['chat-rail.css', 'text/css']],
  ['/chat-stream.js', ['chat-stream.js', 'text/javascript']],
  ['/images.js', ['images.js', 'text/javascript']],
  ['/chat-images.js', ['chat-images.js', 'text/javascript']],
  ['/capture.js', ['capture.js', 'text/javascript']],
  ['/capture-choices.js', ['capture-choices.js', 'text/javascript']],
  ['/tutor-previews.js', ['tutor-previews.js', 'text/javascript']],
  ['/photo-focus.js', ['photo-focus.js', 'text/javascript']],
  ['/photo-focus.css', ['photo-focus.css', 'text/css']],
  ['/lesson-pinyin.js', ['lesson-pinyin.js', 'text/javascript']],
  ['/teaching.js', ['teaching.js', 'text/javascript']],
  ['/pinyin-disclosure.js', ['pinyin-disclosure.js', 'text/javascript']],
  ['/annotations.js', ['annotations.js', 'text/javascript']],
  ['/annotations.css', ['annotations.css', 'text/css']],
  ['/pdf-import.js', ['pdf-import.js', 'text/javascript']],
  ['/icons.js', ['icons.js', 'text/javascript']],
  ['/reading.js', ['reading.js', 'text/javascript']],
  ['/reader-lookup.js', ['reader-lookup.js', 'text/javascript']],
  ['/reading.css', ['reading.css', 'text/css']],
  ['/home.css', ['home.css', 'text/css']],
  ['/study.css', ['study.css', 'text/css']],
  ['/style.css', ['style.css', 'text/css']],
  ['/scrapbook.js', ['scrapbook.js', 'text/javascript']],
  ['/scrapbook.css', ['scrapbook.css', 'text/css']],
  ['/media-policy.js', ['media-policy.js', 'text/javascript']],
]);
// Only the PDF.js resources used by text extraction have public URLs.
const pdfBuild = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist')));
const packageAssets = new Map([
  ['/src/lib/pinyin-syllable.js', [join(dir, '../../src/lib/pinyin-syllable.js'), 'text/javascript']],
  ['/pdfjs/pdf.mjs', [join(pdfBuild, 'pdf.min.mjs'), 'text/javascript']],
  ['/pdfjs/pdf.worker.mjs', [join(pdfBuild, 'pdf.worker.min.mjs'), 'text/javascript']],
]);
for (const [folder, extensions] of [
  ['cmaps', /\.bcmap$/],
  ['standard_fonts', /\.(ttf|pfb)$/],
] as const) {
  const root = join(pdfBuild, '..', folder);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && extensions.test(entry.name))
      packageAssets.set('/pdfjs/' + folder + '/' + entry.name, [join(root, entry.name), 'application/octet-stream']);
  }
}

const imageRoutes = [{ url: '/api/attachments', directory: storage + '.attachments' }];
if (notes) {
  imageRoutes.push({ url: '/api/dev-notes/screenshots', directory: storage + '.dev-notes' });
  files.set('/dev-notes.js', ['dev-notes.js', 'text/javascript']);
  files.set('/dev-notes-queue.js', ['dev-notes-queue.js', 'text/javascript']);
  files.set('/dev-notes.css', ['dev-notes.css', 'text/css']);
  packageAssets.set('/html2canvas.js', [fileURLToPath(import.meta.resolve('html2canvas-pro')), 'text/javascript']);
}

const actionLabels: Record<Exclude<z.infer<typeof actionSchema>['type'], 'answer' | 'readingPosition' | 'saveReading'>, string> = {
  capture: 'Home capture', tutor: 'Ask the tutor', chat: 'Send chat message', reflect: 'Reflect on chat',
  externalLearningMoment: 'Save tutoring moment from ChatGPT', retryExternalTriage: 'Retry external tutor review',
  practice: 'Prepare practice', wrapPractice: 'Wrap up practice', next: 'Next practice card',
  reveal: 'Reveal practice answer', refreshChoice: 'Choose refresh help', skipExercise: 'Skip exercise', skipForToday: 'Skip practice expression',
  contrastFeedback: 'Respond to contrast lesson',
  withdrawAdmission: 'Remove expression from practice', undoAdmissionWithdrawal: 'Undo practice removal',
  newThread: 'Start conversation', selectThread: 'Open conversation', closeQuickChat: 'Close quick chat', importReading: 'Import reading',
  importPdf: 'Import PDF', captureReading: 'Save passage',
  annotate: 'Annotate reading', annotationPost: 'Post margin note',
  mediaReaction: 'Respond to picture', settings: 'Change settings', addWord: 'Add word',
  timeZone: 'Set learning time zone', flagExercise: 'Flag practice exercise',
  lessOfThisTopic: 'Less of this topic',
  clarifyWord: 'Clarify word', retryWord: 'Retry word preparation',
  boardGroup: 'Organize board item', deletePiece: 'Delete scrapbook piece',
};

class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function readBody(req: IncomingMessage, limit: number, tooLarge: string) {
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

async function body(req: IncomingMessage, renderedImport = false) {
  // Allow a 120,000-character Mandarin article, including JSON escapes and line breaks.
  const bytes = await readBody(req, 1024 * 1024, 'Message too large. Send a shorter selection.');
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
const server = createServer(async (req, res) => {
  const requestStarted = performance.now();
  const { end, json, line } = journalResponse(req, res, requestStarted);
  const fail = async (status: number, payload: { error: string; canPaste?: boolean; preview?: unknown }) => {
    if (res.headersSent) {
      line({ type: 'error', status, error: payload.error });
      res.end();
    } else await json(status, payload);
  };
  try {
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
    if (req.method === 'POST' && req.url === '/api/tutor-mcp/moments') {
      // The tunnel's stdio adapter calls the local journal directly.
      if (!direct)
        throw new RequestError(403, 'Tutor intake requires a direct loopback request.');
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        throw new RequestError(415, 'Expected JSON.');
      const moment = learningMomentRequest.parse(await body(req));
      await activity.action(actionLabels.externalLearningMoment, moment.id, async () => {
        await journal.act({ type: 'externalLearningMoment', ...moment });
      });
      await json(200, { id: moment.id });
      return;
    }
    if (req.method === 'POST' && req.url === '/api/extension/import') {
      if (!extensionAuthorized(req.headers.origin, req.headers.authorization))
        throw new RequestError(403, 'Extension import denied. Check the pairing token.');
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        throw new RequestError(415, 'Expected JSON.');
      const input = extensionImport.safeParse(await body(req, true));
      if (!input.success) throw new RequestError(400, 'Expected a source URL, a title and reading paragraphs.');
      await activity.action('Import reading from Chrome', randomUUID(), async () => {
        await json(200, await journal.importFromExtension(input.data));
      });
      return;
    }
    if (req.headers.origin !== undefined && req.headers.origin !== origin)
      throw new RequestError(403, 'Unexpected request origin.');
    const route = req.url?.split('?')[0] ?? '';
    if (notes && route === '/api/dev-notes') {
      if (req.method === 'GET') {
        const after = new URL(req.url!, origin).searchParams.get('after') ?? '0';
        if (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after)))
          throw new RequestError(400, 'Invalid developer note cursor.');
        await json(200, notes.after(Number(after)));
        return;
      }
      if (req.method === 'POST') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json')
          throw new RequestError(415, 'Expected JSON.');
        const input = devNoteInput.safeParse(await body(req));
        if (!input.success) throw new RequestError(400, 'Invalid developer note.');
        await json(201, notes.save(input.data));
        return;
      }
    }
    const imageRoute = imageRoutes.find(({ url }) => route === url || route.startsWith(url + '/'));
    if (imageRoute && req.method === 'POST' && req.url === imageRoute.url) {
      if (req.headers['content-type']?.split(';')[0] !== 'image/jpeg')
        throw new RequestError(415, 'Expected a JPEG screenshot.');
      const bytes = await readBody(req, maxAttachmentBytes, 'Screenshot exceeds 1 MiB.');
      await json(200, { attachmentId: saveJpeg(imageRoute.directory, bytes) });
      return;
    }
    if (imageRoute && req.method === 'GET' && route.startsWith(imageRoute.url + '/')) {
      const bytes = readJpeg(imageRoute.directory, route.slice(imageRoute.url.length + 1));
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      end(bytes);
      return;
    }
    if (req.method === 'GET' && req.url?.split('?')[0] === '/operator/dictionary') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const page = dictionaryPage(storage, params, catalog);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
      end(page);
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
      const revision = params.get('revision');
      if (revision !== null && (!/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))))
        throw new RequestError(400, 'Invalid practice revision.');
      const view = journal.getPractice(revision === null ? undefined : Number(revision), params.get('attemptId') ?? undefined);
      if (view === null) res.writeHead(304, { 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' }).end();
      else await json(200, view);
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/api/reading/')) {
      const url = new URL(req.url, 'http://localhost');
      const paragraphs = journal.readingParagraphs(url.pathname.slice('/api/reading/'.length));
      if (!paragraphs) throw new RequestError(404, 'This reading is unavailable.');
      const preview = url.searchParams.get('preview');
      if (preview !== null) {
        // Home shows the bookmark and the scrapbook shows the opening lines.
        const passage = preview ? paragraphs.find(p => p.id === preview) : paragraphs[0];
        if (!passage) throw new RequestError(404, 'This passage is unavailable.');
        const limit = preview ? 140 : 70;
        const characters = Array.from(passage.text.slice(0, limit * 2 + 2));
        const excerpt = characters.length > limit ? characters.slice(0, limit).join('') + '…' : passage.text;
        await json(200, { excerpt });
      } else await json(200, { paragraphs });
      return;
    }
    if (req.method === 'GET' && route.startsWith('/api/threads/')) {
      let id;
      try { id = decodeURIComponent(route.slice('/api/threads/'.length)); }
      catch { throw new RequestError(400, 'Invalid conversation link.'); }
      const thread = journal.getThread(id);
      if (!thread) throw new RequestError(404, 'This conversation is unavailable.');
      await json(200, thread);
      return;
    }
    if (req.method === 'GET' && (req.url === '/api/state' || req.url === '/api/state?view=attempt')) {
      const state = req.url === '/api/state' ? journal.get() : journal.getForAttempt();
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
        res.writeHead(204).end();
        return;
      }
      if (req.url === '/api/display') {
        journal.confirmDisplay(displayInput.parse(payload));
        res.writeHead(204).end();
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
        res.writeHead(204).end();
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
        await activity.action(lookup.label, randomUUID(), async () => json(200, await lookup.run()), requestStarted);
        return;
      }
      const action = actionSchema.parse(payload);
      if (action.type === 'externalLearningMoment') throw new RequestError(403, 'Use the tutor intake endpoint.');
      // The action body stays identical on retries. Apply the latest interval
      // before Next, Skip or a mode switch makes a budget decision.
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
        await json(200, await journal.act(action));
        return;
      }
      await activity.action(actionLabels[action.type], action.id, async () => {
        const conversation = action.type === 'chat' || (action.type === 'tutor' && !action.wordReplyTo && !action.captureQuestionId);
        if (conversation && req.headers.accept?.split(',').some(type => type.trim() === 'application/x-ndjson')) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
          res.flushHeaders();
          const state = await journal.act(action, text => line({ type: 'delta', text }));
          line({ type: 'done', state });
          res.end();
        } else if (isQuickPracticeAction(action)) {
          await json(200, await journal.actPractice(action));
        } else await json(200, await journal.act(action));
      });
      return;
    }
    const local = files.get(route);
    const asset = local ? [join(dir, 'public', local[0]), local[1]] : packageAssets.get(route);
    if (req.method === 'GET' && asset) {
      let bytes = await readFile(asset[0]);
      if (notes && route === '/') {
        bytes = Buffer.from(bytes.toString().replace('</head>',
          '<link id="dev-notes-style" rel="stylesheet" href="/dev-notes.css" /></head>'));
      }
      res.writeHead(200, {
        'Content-Type': asset[1].startsWith('text/') ? asset[1] + '; charset=utf-8' : asset[1],
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      end(bytes);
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
});
server.listen(port, '127.0.0.1', () => {
  console.log(
    'Mandarin Journal · ' + resolved.profile + ' journal · ' + engine.mode + ' tutor · http://127.0.0.1:' + port +
      '\n  language release ' + release.identity.id + ' · SHA-256 ' + release.identity.digest +
      '\n  ' + storage + (resolved.snapshot ? '\n  snapshot ' + resolved.snapshot : ''),
  );
  if (process.send) process.send({ type: 'listening', profile: resolved.profile, port });
});
