import { z } from 'zod';
import { JournalConflict } from '../reading/annotations.ts';
import { captureFocusSchema, type CaptureFocus } from '../tutor/situations/capture.ts';
import type { PhotoExploration } from '../tutor/situations/photo-explore.ts';
import type { TurnContext } from '../tutor/tutor.ts';

const request = { id: z.uuid(), photoId: z.uuid() };
export const photoReply = z.object({
  ...request, type: z.literal('photoReply'), after: z.uuid(),
  text: z.string().trim().max(2000).default(''), focus: captureFocusSchema.optional(),
}).refine(a => !!(a.text || a.focus), 'Write a question or circle a detail.');
export const retryPhoto = z.object({ ...request, type: z.literal('retryPhoto'), requestId: z.uuid() });
export const photoLink = z.object({ ...request, type: z.literal('photoLink'), turnId: z.uuid(), linked: z.boolean() });
export const photoSeen = z.object({ ...request, type: z.literal('photoSeen') });

type Question = { id: string; text: string; focus?: CaptureFocus };
type PhotoTurn = Question & PhotoExploration & { wordId?: string; linked?: boolean };
export type PhotoSession = {
  revisit: boolean;
  turns: PhotoTurn[];
  pending?: Question;
  failed?: Question;
};

export function requestReply(photo: PhotoSession, action: z.infer<typeof photoReply | typeof retryPhoto>) {
  if (action.type === 'retryPhoto') {
    if (photo.failed?.id !== action.requestId) throw new JournalConflict('This photo has already been retried.');
    photo.pending = { ...photo.failed, id: action.id };
    delete photo.failed;
  } else {
    if (photo.pending || photo.failed || photo.turns.at(-1)?.id !== action.after)
      throw new JournalConflict('This conversation has changed. Reopen the photo in History.');
    photo.pending = { id: action.id, text: action.text, focus: action.focus };
  }
  photo.revisit = false;
}

export function photoContext(photo: PhotoSession, image: Buffer, source: string): TurnContext {
  if (!photo.pending) throw new Error('Missing photo question');
  const { text, focus } = photo.pending;
  return {
    trigger: 'photoExplore', surface: 'home', message: text, image, focus, source,
    saved: [], chatHistory: [],
    tutorHistory: photo.turns.slice(-4).flatMap(turn => [
      { role: 'user', text: turn.text, focus: turn.focus },
      { role: 'assistant', text: turn.reply },
    ]),
  };
}

export function finishPhoto(photo: PhotoSession, id: string, answer?: PhotoExploration) {
  if (photo.pending?.id !== id) return false;
  if (answer) photo.turns.push({ ...photo.pending, ...answer });
  else photo.failed = photo.pending;
  delete photo.pending;
  return true;
}
