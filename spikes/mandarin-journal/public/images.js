const maxSourceBytes = 20 * 1024 * 1024;
const maxScreenshotBytes = 1024 * 1024;
const maxScreenshotSide = 1600;

export function attachmentUrl(id) {
  if (typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)) return '/api/attachments/' + id;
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
