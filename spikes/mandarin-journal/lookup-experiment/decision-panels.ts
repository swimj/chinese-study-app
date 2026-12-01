import { parseArgs } from 'node:util';
import { decisionCases, missingSenseCases } from './decision-cases.ts';

export function decisionPanelArgs(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: { panel: { type: 'string', default: 'original' } } });
  if (values.panel !== 'original' && values.panel !== 'missing-senses') {
    throw new Error('Expected --panel original or --panel missing-senses');
  }
  return { fixtures: values.panel === 'original' ? decisionCases : missingSenseCases, positionals };
}
