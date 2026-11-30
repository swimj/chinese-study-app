export function readProviderMetadata(provider: string | null | undefined, raw: unknown): {
  upstreamProvider: string | null;
  providerTiming: Record<string, number>;
} {
  const providerTiming: Record<string, number> = {};
  if (provider !== 'openrouter' || !raw || typeof raw !== 'object') {
    return { upstreamProvider: null, providerTiming };
  }
  const { provider: upstream, openrouter_metadata: metadata } = raw as Record<string, unknown>;
  const upstreamProvider = typeof upstream === 'string' ? upstream.trim() || null : null;
  // OpenRouter reports generation_time in milliseconds from upstream dispatch to body end.
  // https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion
  if (metadata && typeof metadata === 'object' && 'generation_time' in metadata) {
    const duration = metadata.generation_time;
    if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) {
      providerTiming['Upstream generation'] = duration;
    }
  }
  return { upstreamProvider, providerTiming };
}
