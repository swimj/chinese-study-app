// Only call on a decoded journal body. Learner images are attachments, separate
// from these automatic suggestions, even when a suggestion was kept on the board.
type StoredBody = {
  media?: unknown[];
  mediaDecisions?: unknown[];
  mediaJobs?: unknown[];
  settings?: { timeZone?: string; pictures?: unknown };
  board?: { deletedPieces: { kind: string }[] };
};

export function discardOldPictures(body: StoredBody) {
  const deleted = body.board?.deletedPieces ?? [];
  const kept = deleted.filter(piece => piece.kind !== 'media');
  const exclusions = {
    items: body.media?.length ?? 0,
    decisions: body.mediaDecisions?.length ?? 0,
    jobs: body.mediaJobs?.length ?? 0,
    settings: Number(Object.hasOwn(body.settings ?? {}, 'pictures')),
    hiddenPieces: deleted.length - kept.length,
  };
  const changed = 'media' in body || 'mediaDecisions' in body || 'mediaJobs' in body ||
    exclusions.settings > 0 || exclusions.hiddenPieces > 0;
  delete body.media;
  delete body.mediaDecisions;
  delete body.mediaJobs;
  if (body.settings) delete body.settings.pictures;
  if (body.board && exclusions.hiddenPieces) body.board.deletedPieces = kept;
  return { changed, exclusions };
}
