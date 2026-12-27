import { readdirSync } from 'node:fs';

export const versions = ['000_base', ...readdirSync(import.meta.dirname)
  .filter(file => file.endsWith('.sql')).sort().map(file => file.slice(0, -4))];
