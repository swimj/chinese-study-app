// These reads never schedule work. Keep state and Practice polling on the
// command path, since both can deal a card and advance the learning day.
import type { State } from '../journal.ts';
import type { ReadingDocument } from '../reading/reading.ts';
import { AttachmentError, attachmentIdSchema } from '../storage/attachments.ts';

type Thread = State['threads'][number];
export function threadSummary(thread: Pick<Thread, 'id' | 'title' | 'turns'>) {
  return { id: thread.id, title: thread.title, lastTurnId: thread.turns.at(-1)?.id ?? null };
}

export type ImageKind = 'developer' | 'attachment';
export type Content = {
  thread(id: string): Promise<(ReturnType<typeof threadSummary> & { turns: Thread['turns']; revision: number }) | null>;
  paragraphs(id: string): Promise<ReadingDocument['paragraphs'] | undefined>;
  image(kind: ImageKind, id: string): Promise<Buffer | undefined>;
};
export const contentPath = (path: string) =>
  /^\/api\/(attachments|reading|threads|dev-notes\/screenshots)\//.test(path);

export async function contentResponse(content: Content, path: string, operator: boolean) {
  const error = (status: number, message: string) => ({ status, body: { error: message } });
  const route = path.split('?')[0];
  if (route.startsWith('/api/threads/')) {
    let id;
    try {
      id = decodeURIComponent(route.slice('/api/threads/'.length));
    } catch {
      return error(400, 'Invalid conversation link.');
    }
    const thread = await content.thread(id);
    return thread ? { status: 200, body: thread } : error(404, 'This conversation is unavailable.');
  }
  if (route.startsWith('/api/reading/')) {
    const url = new URL(path, 'http://localhost');
    const paragraphs = await content.paragraphs(url.pathname.slice('/api/reading/'.length));
    if (!paragraphs) return error(404, 'This reading is unavailable.');
    const preview = url.searchParams.get('preview');
    if (preview === null) return { status: 200, body: { paragraphs } };
    const passage = preview ? paragraphs.find((p) => p.id === preview) : paragraphs[0];
    if (!passage) return error(404, 'This passage is unavailable.');
    const limit = preview ? 140 : 70;
    const characters = Array.from(passage.text.slice(0, limit * 2 + 2));
    const excerpt = characters.length > limit ? characters.slice(0, limit).join('') + '…' : passage.text;
    return { status: 200, body: { excerpt } };
  }
  const developer = route.startsWith('/api/dev-notes/screenshots/');
  if (developer && !operator) return error(404, 'Page not found.');
  const id = route.slice((developer ? '/api/dev-notes/screenshots/' : '/api/attachments/').length);
  if (!attachmentIdSchema.safeParse(id).success) return error(400, 'Invalid screenshot ID.');
  try {
    const bytes = await content.image(developer ? 'developer' : 'attachment', id);
    if (bytes) return { status: 200, body: bytes };
  } catch (e) {
    if (!(e instanceof AttachmentError && e.status === 404)) throw e;
  }
  return error(404, 'Screenshot unavailable.');
}

// Only transform bytes returned by the journal's normal attachment read.
// Keep decoding outside the hosted transaction. No derivative is stored.
export async function imageBytes(path: string, original: Buffer) {
  if (!path.startsWith('/api/attachments/') || !new URL(path, 'http://localhost').searchParams.has('thumbnail'))
    return original;
  const { default: sharp } = await import('sharp');
  return sharp(original, { limitInputPixels: 16_000_000 })
    .autoOrient()
    .resize(128, 128, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 75 })
    .toBuffer()
    .catch(() => undefined); // A damaged photo must never fall back to sending the original.
}
