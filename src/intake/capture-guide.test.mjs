import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { saveAttachment } from '../storage/attachments.ts';

const focus = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 };
const phrase = { kind: 'phrase', text: '我昨天有去超市。' };
const photo = { kind: 'photo', text: '', focus, attachmentId: '0'.repeat(64) };

test('guide accepts a line or an uploaded photo with an optional region', async () => {
  const { captureGuideRequest } = await import('./capture-guide.ts');
  assert.deepEqual(captureGuideRequest.parse(photo), photo);
  assert.deepEqual(captureGuideRequest.parse(phrase), phrase);
  for (const invalid of [
    { ...phrase, text: ' ' }, { ...phrase, text: '天'.repeat(2049) }, { ...phrase, focus },
    { ...photo, attachmentId: undefined }, { ...photo, focus: { ...focus, width: 1 } },
  ]) assert.equal(captureGuideRequest.safeParse(invalid).success, false);
});

test('offline guide offers familiar actions and sometimes a specific question', async () => {
  const { guideCapture } = await import('./capture-guide.ts');
  assert.deepEqual(await guideCapture(phrase, 'demo', ':memory:'), {
    actions: ['wording', 'understanding'], suggestion: 'Why 有去 instead of 去了?',
  });
  assert.deepEqual(await guideCapture({ ...phrase, text: '你可真行' }, 'demo', ':memory:'), {
    actions: ['explain', 'tone'], suggestion: 'What does 可 add here?',
  });
  assert.equal((await guideCapture({ ...phrase, text: '石沉大海' }, 'demo', ':memory:')).suggestion, null);
  await assert.rejects(guideCapture(photo, 'demo', ':memory:'), { status: 404 });
});

test('guide SDK sends only the material being considered and bounds the choices it can return', async t => {
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1/v1';
  const folder = mkdtempSync(join(tmpdir(), 'capture-guide-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'test.sqlite');
  const jpeg = readFileSync(new URL('../../test/river-postcard.jpg', import.meta.url));
  const input = { ...photo, attachmentId: saveAttachment(path, jpeg) };
  const { guideCapture } = await import('./capture-guide.ts');
  let request;
  let reply = await guideCapture(input, 'demo', path);
  assert.deepEqual(reply, { actions: ['read', 'sense'], suggestion: null });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'http://127.0.0.1:1/v1/responses');
    request = JSON.parse(options.body);
    return Response.json({
      id: 'resp_guide', object: 'response', status: 'completed',
      output: [{ id: 'msg_guide', type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', annotations: [], text: JSON.stringify(reply) }] }],
      usage: { input_tokens: 6, output_tokens: 7, total_tokens: 13 },
    });
  });
  assert.deepEqual(await guideCapture(input, 'live', path), reply);
  assert.equal(request.store, false);
  assert.equal(request.max_output_tokens, 512);
  assert.deepEqual(request.tools ?? [], []);
  const [note, image] = request.input.find(item => item.role === 'user').content;
  assert.deepEqual(JSON.parse(note.text), { kind: 'photo', text: '', focus });
  assert.equal(image.image_url, 'data:image/jpeg;base64,' + jpeg.toString('base64'));
  await assert.rejects(guideCapture(phrase, 'live', path), /Unexpected capture choices/);
  reply = { actions: ['tone', 'tone'], suggestion: null };
  await assert.rejects(guideCapture(phrase, 'live', path), /Unexpected capture choices/);
  reply = { actions: ['explain', 'wording'], suggestion: 'Here is an answer.' };
  assert.equal((await guideCapture(phrase, 'live', path)).suggestion, null);
  assert.deepEqual(JSON.parse(request.input.find(item => item.role === 'user').content), phrase);
});
