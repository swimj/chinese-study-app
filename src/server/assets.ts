import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../../', import.meta.url));
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/operator/invitations', ['invitations.html', 'text/html']],
  ['/operator/invitations.js', ['invitations.js', 'text/javascript']],
  ['/operator/invitations.css', ['invitations.css', 'text/css']],
  ['/operator/activity', ['model-activity.html', 'text/html']],
  ['/preparation-story.js', ['preparation-story.js', 'text/javascript']],
  ['/model-activity.js', ['model-activity.js', 'text/javascript']],
  ['/model-activity.css', ['model-activity.css', 'text/css']],
  ['/display.js', ['display.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/journal.css', ['journal.css', 'text/css']],
  ['/composers.js', ['composers.js', 'text/javascript']],
  ['/practice-text.js', ['practice-text.js', 'text/javascript']],
  ['/practice-clock.js', ['practice-clock.js', 'text/javascript']],
  ['/practice-form-actions.js', ['practice-form-actions.js', 'text/javascript']],
  ['/turn-progress.js', ['turn-progress.js', 'text/javascript']],
  ['/chat-drafts.js', ['chat-drafts.js', 'text/javascript']],
  ['/chat-rail.js', ['chat-rail.js', 'text/javascript']],
  ['/chat-rail.css', ['chat-rail.css', 'text/css']],
  ['/chat-stream.js', ['chat-stream.js', 'text/javascript']],
  ['/images.js', ['images.js', 'text/javascript']],
  ['/chat-images.js', ['chat-images.js', 'text/javascript']],
  ['/photo-session.js', ['photo-session.js', 'text/javascript']],
  ['/photo-session.css', ['photo-session.css', 'text/css']],
  ['/photo-exploration.js', ['photo-exploration.js', 'text/javascript']],
  ['/stash-history.js', ['stash-history.js', 'text/javascript']],
  ['/capture.js', ['capture.js', 'text/javascript']],
  ['/capture-choices.js', ['capture-choices.js', 'text/javascript']],
  ['/tutor-previews.js', ['tutor-previews.js', 'text/javascript']],
  ['/photo-focus.js', ['photo-focus.js', 'text/javascript']],
  ['/photo-focus.css', ['photo-focus.css', 'text/css']],
  ['/pinyin-syllable.js', ['pinyin-syllable.js', 'text/javascript']],
  ['/lesson-pinyin.js', ['lesson-pinyin.js', 'text/javascript']],
  ['/teaching.js', ['teaching.js', 'text/javascript']],
  ['/pinyin-disclosure.js', ['pinyin-disclosure.js', 'text/javascript']],
  ['/annotations.js', ['annotations.js', 'text/javascript']],
  ['/annotations.css', ['annotations.css', 'text/css']],
  ['/pdf-import.js', ['pdf-import.js', 'text/javascript']],
  ['/icons.js', ['icons.js', 'text/javascript']],
  ['/library.js', ['library.js', 'text/javascript']],
  ['/reading.js', ['reading.js', 'text/javascript']],
  ['/reader-lookup.js', ['reader-lookup.js', 'text/javascript']],
  ['/reading.css', ['reading.css', 'text/css']],
  ['/home.css', ['home.css', 'text/css']],
  ['/study.css', ['study.css', 'text/css']],
  ['/style.css', ['style.css', 'text/css']],
  ['/home-history.js', ['home-history.js', 'text/javascript']],
  ['/home.js', ['home.js', 'text/javascript']],
]);
// Only the PDF.js resources used by text extraction have public URLs.
const pdfBuild = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist')));
const packageAssets = new Map([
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

files.set('/dev-notes.js', ['dev-notes.js', 'text/javascript']);
files.set('/dev-notes-queue.js', ['dev-notes-queue.js', 'text/javascript']);
files.set('/dev-notes.css', ['dev-notes.css', 'text/css']);
packageAssets.set('/html2canvas.js', [fileURLToPath(import.meta.resolve('html2canvas-pro')), 'text/javascript']);

files.set('/session.js', ['session.js', 'text/javascript']);

export const developerAsset = (route: string) => route.startsWith('/dev-notes') || route === '/html2canvas.js';
export const operatorOnly = (route: string) => developerAsset(route) ||
  /^\/(api\/)?operator(\/|$)|^\/api\/dev-notes|^\/(model-activity|preparation-story)/.test(route);

export async function assetFor(route: string, notes: boolean) {
  if (!notes && developerAsset(route)) return;
  const local = files.get(route);
  const asset = local ? [join(dir, 'public', local[0]), local[1]] : packageAssets.get(route);
  if (!asset) return;
  let bytes = await readFile(asset[0]);
  if (notes && route === '/') {
    bytes = Buffer.from(bytes.toString().replace('</head>',
      '<link id="dev-notes-style" rel="stylesheet" href="/dev-notes.css" /></head>'));
  }
  return { bytes, type: asset[1].startsWith('text/') ? asset[1] + '; charset=utf-8' : asset[1] };
}
