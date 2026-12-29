import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { State } from '../src/journal.ts';

// Delayed saves compare receipt order with the original deletion, including after import.
export function recordOldDeletion(path: string, kind: State['board']['deletedPieces'][number]['kind'], pieceId: string) {
  using db = new DatabaseSync(path);
  const actionId = randomUUID();
  const request = { id: actionId, type: 'deletePiece', kind, pieceId };
  db.prepare('INSERT INTO receipts VALUES (?,?)').run(actionId, createHash('sha256').update(JSON.stringify(request)).digest('hex'));
  db.prepare("UPDATE journal SET revision=revision+1, body=json_insert(body,'$.board.deletedPieces[#]',json(?))")
    .run(JSON.stringify({ kind, pieceId, actionId }));
  return actionId;
}
