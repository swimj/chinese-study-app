import type { JournalStorage } from './journal-storage.ts';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const maxAttachmentBytes = 1024 * 1024;
export const attachmentIdSchema = z.string().length(64).regex(/^[a-f0-9]{64}$/u);

export class AttachmentError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Check frame and scan structure without decoding pixels. Entropy data can
// contain escaped marker bytes and restart markers.
function isJpeg(bytes: Buffer, maxDimension: number): boolean {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return false;
  let offset = 2;
  let frame = false;
  let inScan = false;
  let sawScan = false;
  while (offset < bytes.length) {
    if (inScan) offset = bytes.indexOf(0xff, offset);
    if (offset < 0 || bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (inScan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    inScan = false;
    if (marker === 0xd9) return sawScan && offset === bytes.length;
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8) || offset + 2 > bytes.length) return false;

    const length = bytes.readUInt16BE(offset);
    const end = offset + length;
    if (length < 2 || end > bytes.length - 2) return false;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 11 || length !== 8 + 3 * bytes[offset + 7] ||
          !bytes.readUInt16BE(offset + 3) || !bytes.readUInt16BE(offset + 5)) return false;
      if (bytes.readUInt16BE(offset + 3) > maxDimension ||
          bytes.readUInt16BE(offset + 5) > maxDimension) {
        throw new AttachmentError(413, `Screenshot exceeds ${maxDimension} pixels per side.`);
      }
      frame = true;
    }
    if (marker === 0xda) {
      if (!frame || length < 8 || length !== 6 + 2 * bytes[offset + 2]) return false;
      inScan = sawScan = true;
    }
    offset = end;
  }
  return false;
}

export function saveAttachment(journalPath: string, bytes: Buffer): string {
  return saveJpeg(journalPath + '.attachments', bytes);
}

export function validateJpeg(bytes: Buffer, maxDimension = Infinity): void {
  if (bytes.length > maxAttachmentBytes) throw new AttachmentError(413, 'Screenshot exceeds 1 MiB.');
  if (!isJpeg(bytes, maxDimension)) throw new AttachmentError(400, 'Invalid JPEG screenshot.');
}

export type ImageStore = string | { db: import('./unit.ts').Unit; kind: 'attachment' | 'developer' };
export function saveJpeg(directory: ImageStore, bytes: Buffer): string {
  validateJpeg(bytes);
  const id = createHash('sha256').update(bytes).digest('hex');
  if (typeof directory !== 'string') {
    directory.db.images.set(directory.kind + '/' + id, bytes);
    return id;
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, id + '.jpg');
  const temp = join(directory, randomUUID() + '.tmp');
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true });
    // Publish a complete file once, even when two processes upload it together.
    linkSync(temp, path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || !readFileSync(path).equals(bytes)) throw err;
  } finally {
    rmSync(temp, { force: true });
  }
  return id;
}

export function readAttachment(journalPath: JournalStorage, id: string): Buffer {
  if (typeof journalPath !== 'string') return readJpeg({ db: journalPath.db, kind: 'attachment' }, id);
  return readJpeg(journalPath + '.attachments', id);
}

export function readJpeg(directory: ImageStore, id: string): Buffer {
  if (!attachmentIdSchema.safeParse(id).success) throw new AttachmentError(400, 'Invalid screenshot ID.');
  if (typeof directory !== 'string') {
    const row = directory.db.images.get(directory.kind + '/' + id);
    if (!row) throw new AttachmentError(404, 'Screenshot unavailable.');
    return Buffer.from(row);
  }
  try {
    return readFileSync(join(directory, id + '.jpg'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT')
      throw new AttachmentError(404, 'Screenshot unavailable.');
    throw err;
  }
}

// The caller chooses the exact image from conversation history before
// requesting bytes. A hosted lookup runs in its own scoped transaction.
export async function fetchAttachment(storage:JournalStorage, id:string) {
  if (typeof storage === 'string' || !storage.image) return readAttachment(storage,id);
  if (!attachmentIdSchema.safeParse(id).success) throw new AttachmentError(400,'Invalid screenshot ID.');
  const bytes = await storage.image('attachment',id);
  if (!bytes) throw new AttachmentError(404,'Screenshot unavailable.');
  return bytes;
}
