// Only fixed categories and counts may cross the CLI boundary. SQLite, JSON,
// Zod and filesystem exceptions may contain learner text or paths.
export class SourceError extends Error {}

export function requireSource(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new SourceError(reason);
}

export function checked<T>(reason: string, read: () => T): T {
  try { return read(); }
  catch (error) {
    if (error instanceof SourceError) throw error;
    throw new SourceError(reason);
  }
}
