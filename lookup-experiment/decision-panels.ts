import { parseArgs } from 'node:util';
import { decisionCases, missingSenseCases } from './decision-cases.ts';
import { presentationFlags, readPresentation } from './decision-presentation-args.ts';

export function decisionPanelArgs(args: string[], allowPresentation = false) {
  const { values, positionals, tokens } = parseArgs({ args, allowPositionals: true, tokens: true,
    options: { panel: { type: 'string', default: 'original' }, ...presentationFlags } });
  if (values.panel !== 'original' && values.panel !== 'missing-senses') {
    throw new Error('Expected --panel original or --panel missing-senses');
  }
  // An explicit baseline runs under the same deadline as the other eight
  // presentations. With neither flag, retain the model-comparison protocol.
  const experimental = tokens.some(t => t.kind === 'option' && (t.name === 'window' || t.name === 'format'));
  if (experimental && !allowPresentation) throw new Error('Only decision-run.ts accepts --window and --format');
  const presentation = experimental ? readPresentation(values) : undefined;
  return { fixtures: values.panel === 'original' ? decisionCases : missingSenseCases, positionals, presentation };
}
