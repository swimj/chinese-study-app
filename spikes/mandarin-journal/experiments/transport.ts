import https from 'node:https';
import type { DecisionPost } from '../lookup-experiment/decision-provider.ts';
import type { Probe, Timing } from '../lookup-experiment/decision-probes.ts';

// Each fresh trial (or pair) gets exactly one socket pool and a full TLS handshake.
export function newAgent() {
  return new https.Agent({ keepAlive: true, maxSockets: 1, maxCachedSessions: 0 });
}

export function measure(agent: https.Agent, route: Probe['route']) {
  const timing: Timing = { connection: 'unknown', setupMs: null };
  const post: DecisionPost = (url, headers, request, signal) => new Promise((resolve, reject) => {
    const start = performance.now();
    const target = route === 'v1' || route === 'cloudflare' ? 'https://openrouter.ai/api/v1/decisions' : url;
    const body = route === 'cloudflare' ? { ...request, provider: { only: ['cloudflare'] } } : request;
    const req = https.request(target, { method: 'POST', agent, headers, signal }, res => {
      const status = res.statusCode!;
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.once('error', reject);
      res.once('end', () => resolve({ status, ok: status >= 200 && status < 300, text: async () => text }));
    });
    req.once('error', reject);
    req.once('socket', socket => {
      // A closed or timed-out first request can force a reconnect on the second.
      timing.connection = req.reusedSocket ? 'reused' : 'new';
      if (req.reusedSocket) timing.setupMs = 0;
      else socket.once('secureConnect', () => { timing.setupMs = Math.round(performance.now() - start); });
    });
    req.end(JSON.stringify(body));
  });
  return { timing, post };
}
