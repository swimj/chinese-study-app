// Strict ask output emits the schema's reply string first. Decode only complete
// JSON string tokens. A different field order falls back to the validated reply.
export function tutorReplyStream(onText: (text: string) => void) {
  let buffer = '';
  let state: 'key' | 'reply' | 'done' = 'key';
  let emitted = '';
  return {
    append(delta: string) {
      if (state === 'done') return;
      buffer += delta;
      if (state === 'key') {
        const first = /^\s*\{\s*"([^"]*)"\s*:\s*(\S)/.exec(buffer);
        if (!first) return;
        if (first[1] !== 'reply' || first[2] !== '"') {
          state = 'done';
          return;
        }
        state = 'reply';
        buffer = buffer.slice(first[0].length);
      }
      const tokens = /^(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*/.exec(buffer)![0];
      if (tokens) {
        const decoded: string = JSON.parse('"' + tokens + '"');
        emitted += decoded;
        onText(decoded);
        buffer = buffer.slice(tokens.length);
      }
      if (buffer.startsWith('"')) state = 'done';
    },
    complete(reply: string) {
      if (reply.startsWith(emitted) && reply.length > emitted.length) onText(reply.slice(emitted.length));
    },
  };
}
