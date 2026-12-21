import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { importArticle, openPage } from '../import-reading.ts';
import { ImportError, inspectReading, rejectedImport } from '../import-validation.ts';
import type { WebReading } from '../reading.ts';

export type Article = Pick<WebReading, 'title' | 'sourceUrl' | 'kind' | 'paragraphs'>;
type Download = { article: Article; review: boolean };
type Failure = { status: number; message: string };

// Also exclude the Azure platform virtual IP, classified as ordinary
// unicast, and malformed DNS names with extra terminal dots.
function checkAddress(address: string) {
  if (address === '168.63.129.16' || address.endsWith('..')) {
    throw new ImportError(422, 'Enter a public HTTP or HTTPS article URL.');
  }
}

export async function fetchArticle(url: URL): Promise<Download> {
  const { title, sourceUrl, kind, paragraphs } = await importArticle(url,
    (target, signal) => openPage(target, signal, checkAddress));
  const article = { title, sourceUrl, kind, paragraphs };
  if ([title, ...paragraphs.map(p => p.text)].some(s => s.includes('\0'))) {
    throw new ImportError(422, 'The page could not be decoded.');
  }
  const verdict = inspectReading(article);
  const rejection = rejectedImport(verdict);
  if (rejection) throw rejection;
  return { article, review: verdict === 'uncertain' };
}

// Untrusted HTML parsing and decompression are synchronous. Keep both off
// web's event loop, with an outer deadline even for pathological input.
if (!isMainThread) {
  try {
    parentPort!.postMessage(await fetchArticle(new URL(workerData)));
  } catch (error) {
    const failure = error instanceof ImportError ? { status: error.status, message: error.message }
      : { status: 502, message: 'The source website could not be reached.' };
    if (/HTTP (401|403|407|429|451)\./.test(failure.message)) failure.message = 'The site blocked access to this page.';
    parentPort!.postMessage(failure);
  }
}

export async function download(url: URL): Promise<Download> {
  const thread = new Worker(new URL(import.meta.url), {
    workerData: url.href, env: {}, resourceLimits: { maxOldGenerationSizeMb: 96 },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<Download>((resolve, reject) => {
      timer = setTimeout(() => reject(new ImportError(504, 'The source website took too long to respond.')), 14_000);
      thread.once('message', (message: Download | Failure) => {
        if ('article' in message) resolve(message);
        else reject(new ImportError(message.status, message.message));
      });
      const failed = () => reject(new ImportError(422, 'The page could not be processed.'));
      thread.once('error', failed);
      thread.once('exit', failed);
    });
  } finally {
    clearTimeout(timer);
    await thread.terminate();
  }
}
