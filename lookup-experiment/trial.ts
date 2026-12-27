import { LookupModelError } from '../src/reading/reader-model.ts';

export async function recordAttempt<T>(call: () => Promise<T>) {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof LookupModelError)) throw error;
    const { model, provider, request, raw, elapsedMs } = error;
    return { model, provider, request, raw, elapsedMs, error: error.message, answer: null };
  }
}

export function stopAfterError(message: string) {
  process.exitCode = 1;
  // Preserve a rejected configuration once. Per-case output failures stay in the comparison.
  return /Missing |HTTP (?:400|401|402|403|404|422)\b/.test(message);
}
