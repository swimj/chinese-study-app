function responseObject(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function providerName(value: unknown) {
  return typeof value === 'string' ? value.trim() || null : null;
}

function reportedProviders(values: unknown, matches: (entry: Record<string, unknown>) => boolean) {
  const names = new Set<string | null>();
  if (Array.isArray(values)) {
    for (const value of values) {
      const entry = responseObject(value);
      if (entry && matches(entry)) names.add(providerName(entry.provider));
    }
  }
  return names;
}

function upstreamProviderName(response: Record<string, unknown>, metadata: Record<string, unknown> | undefined) {
  const reported = providerName(response.provider);
  if (reported) return reported;

  // A successful attempt identifies who answered after a fallback. Endpoint
  // selection can identify the upstream when the response omits such attempts.
  const successful = reportedProviders(metadata?.attempts, ({ status }) =>
    typeof status === 'number' && Number.isInteger(status) && status >= 200 && status < 300);
  const candidates = successful.size ? successful :
    reportedProviders(responseObject(metadata?.endpoints)?.available, ({ selected }) => selected === true);
  const [name] = candidates;
  return candidates.size === 1 ? name ?? null : null;
}

export function readProviderMetadata(provider: string | null | undefined, raw: unknown): {
  upstreamProvider: string | null;
  providerTiming: Record<string, number>;
} {
  const providerTiming: Record<string, number> = {};
  const response = responseObject(raw);
  if (provider !== 'openrouter' || !response) return { upstreamProvider: null, providerTiming };
  const metadata = responseObject(response.openrouter_metadata);
  // OpenRouter reports generation_time in milliseconds from upstream dispatch to body end.
  // https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion
  const duration = metadata?.generation_time;
  if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) {
    providerTiming['Upstream generation'] = duration;
  }
  return { upstreamProvider: upstreamProviderName(response, metadata), providerTiming };
}
