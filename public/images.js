import { session, journalRequest } from './session.js';

const maxSourceBytes = 20 * 1024 * 1024;
const maxScreenshotBytes = 1024 * 1024;
const maxScreenshotSide = 1600;

export function attachmentUrl(id) {
  if (typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)) return '/api/attachments/' + id;
}

// <img> and new-tab navigations cannot carry the session headers. A hosted
// thumbnail uses a document-owned URL. Its link opens another signed view,
// so an already-open photo tab is closed by the same sign-out as the Journal.
const sources = new WeakMap();
const photos = new Map();

async function photoUrl(path) {
  const response = await journalRequest(path);
  if (!response.ok) throw new Error('Could not open screenshot.');
  const bytes = await response.blob();
  session.signal.throwIfAborted();
  const url = URL.createObjectURL(bytes);
  session.signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
  return url;
}

function photoLink(path) {
  return session ? '/?photo#' + path.split('/').at(-1) : path;
}

// Transcripts can be built while their rooms are hidden.
// Defer the request itself, including the authenticated fetch on hosted.
export function showWhenVisible(image, path, link) {
  if (link) link.href = photoLink(path);
  if (!globalThis.IntersectionObserver) return showScreenshot(image, path);
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    if (!session?.signal.aborted && image.isConnected) showScreenshot(image, path);
  });
  observer.observe(image);
}

export function showScreenshot(image, path, link) {
  if (link) link.href = photoLink(path);
  if (sources.get(image) === path) return;
  sources.set(image, path);
  image.removeAttribute('src');
  if (!path) return;
  if (!session || path.startsWith('blob:')) {
    image.src = path;
    return;
  }
  if (!photos.has(path)) photos.set(path, photoUrl(path).catch(() => {
    photos.delete(path);
  }));
  photos.get(path).then(url => {
    // A draft may have been replaced while its old screenshot was loading.
    if (sources.get(image) !== path || session.signal.aborted) return;
    if (url) image.src = url;
    else {
      sources.delete(image);
      image.dispatchEvent(new Event('error'));
    }
  });
}

export async function prepareScreenshot(file) {
  if (file.type && !file.type.startsWith('image/')) throw new Error('Choose an image for the screenshot.');
  if (file.size > maxSourceBytes) throw new Error('Choose an image under 20 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('Could not open this image. Try a PNG or JPEG screenshot.');
    }
    const scale = Math.min(1, maxScreenshotSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not prepare the screenshot.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.8, 0.68, 0.55]) {
      const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (jpeg?.type === 'image/jpeg' && jpeg.size < maxScreenshotBytes) return jpeg;
    }
    throw new Error('Could not fit this screenshot under 1 MB. Try cropping it first.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
