// Inclusive probability of the winning option.
const threshold = 0.85;

export const readerDecisionPolicy = {
  version: 5, model: 'liquid/d1-ultra', threshold, timeoutMs: 1_200,
  presentation: { window: 'sentence', format: 'inline' },
} as const;

export const recallShadowPolicy = {
  version: 'recall-shadow-v2', threshold, timeoutMs: 1_200,
  arms: {
    'meaning-binary': { provider: 'openai', model: 'gpt-6-luna' },
    'meaning-graded': { provider: 'openrouter', model: 'liquid/d1-ultra' },
  },
} as const;
