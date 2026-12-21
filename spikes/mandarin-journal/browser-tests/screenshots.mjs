export async function screenshot(page, width, height) {
  const bytes = await page.evaluate(async ({ width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fffbf2';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#20342d';
    context.font = '48px sans-serif';
    context.fillText('请问，去火车站怎么走？', 24, 72);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await png.arrayBuffer()));
  }, { width, height });
  return { name: 'test-screenshot.png', mimeType: 'image/png', buffer: Buffer.from(bytes) };
}

export async function transferScreenshot(field, { name, mimeType, buffer }, kind) {
  await field.evaluate((element, { name, mimeType, bytes, kind }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
    const event = kind === 'paste'
      ? new Event('paste', { bubbles: true, cancelable: true })
      : new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true });
    // Firefox supplies its own empty clipboard for constructed ClipboardEvents.
    // Give the simulated paste the same file list a system paste hands to the form.
    if (kind === 'paste') Object.defineProperty(event, 'clipboardData', { value: transfer });
    element.dispatchEvent(event);
  }, { name, mimeType, bytes: [...buffer], kind });
}
