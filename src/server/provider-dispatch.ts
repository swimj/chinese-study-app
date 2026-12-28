import { AsyncLocalStorage } from 'node:async_hooks';

// A prepared transport belongs to one call. Jobs started by a lookup inherit
// its owner, so never put an exemption in the async context.
type Purpose = 'lookup' | 'checkpoint';
type Dispatch = { send: typeof fetch; saveMs: number };
export type PrepareProvider = (purpose: Purpose) => Promise<Dispatch>;
export const providerOwner = new AsyncLocalStorage<PrepareProvider>();

export async function prepareProviderCall(purpose: Purpose): Promise<Dispatch> {
  const prepare = providerOwner.getStore();
  // Outside a worker there is no asynchronous save. In a worker the global
  // fetch guard still rejects a request that has lost its owner.
  return prepare ? prepare(purpose) : { send: fetch, saveMs: 0 };
}
