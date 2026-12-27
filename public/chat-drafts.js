// Remember positions only. Never retain clipboard contents separately from
// the draft. Talk and the quick-chat window edit the same draft.
export function editPastes(ui, id, value, event) {
  const ranges = ui.chatPastes?.[id] ?? [];
  const paste = event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop';
  if (!ranges.length && !paste) return [];
  const before = ui.chatDrafts?.[id] ?? '';
  const delta = value.length - before.length;
  // The caret disambiguates repeated characters on either side of a paste.
  const end = event.target.selectionEnd;
  let start = 0;
  while (start < end && before[start] === value[start]) start++;
  let tail = value.length;
  while (tail > end && before[tail - delta - 1] === value[tail - 1]) tail--;
  start = Math.min(start, tail - delta);
  const next = [];
  for (const [a, b] of ranges) if (a < start) next.push([a, Math.min(b, start)]);
  if (paste && start < tail) next.push([start, tail]);
  for (const [a, b] of ranges) if (b + delta > tail) next.push([Math.max(a + delta, tail), b + delta]);
  return next;
}

export function chatMessage(ui, id, value) {
  const message = value.trim();
  const offset = value.length - value.trimStart().length;
  const pasted = (ui.chatPastes?.[id] ?? [])
    .map(([a, b]) => [Math.max(0, a - offset), Math.min(message.length, b - offset)])
    .filter(([a, b]) => a < b);
  return { message, ...(pasted.length && { pasted }) };
}

export function restoreChatDraft(ui, id, action, writeDraft) {
  const offset = action.message ? action.message.length + 1 : 0;
  const ranges = (ui.chatPastes?.[id] ?? []).map(([a, b]) => [a + offset, b + offset]);
  writeDraft(id, [action.message, ui.chatDrafts?.[id]].filter(Boolean).join('\n'), [...(action.pasted ?? []), ...ranges]);
}
