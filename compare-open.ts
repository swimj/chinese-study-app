import { parseArgs } from 'node:util';
import { demoTutor } from './src/practice/practice.ts';
import { initialReading, readingSource } from './src/reading/reading.ts';
import { openFormat } from './src/tutor/situations/core.ts';
import { validateTurn } from './src/tutor/situations/index.ts';
import { TUTOR_MODEL, tutorTurn, type TurnContext } from './src/tutor/tutor.ts';

const usage = `npm run --silent journal:compare-open -- [--demo] 'passage text'
npm run --silent journal:compare-open -- [--demo] --fixture reading-id/paragraph-id

The scripted tutor has all three formats for riverside-kiosk/opening,
riverside-kiosk/umbrellas and after-the-show/opening.`;

async function main() {
  const { values, positionals } = parseArgs({
    options: { demo: { type: 'boolean' }, fixture: { type: 'string' }, help: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.help) return console.log(usage);

  let source: string;
  if (values.fixture !== undefined && !positionals.length) {
    if (!/^[^/]+\/[^/]+$/.test(values.fixture)) throw new Error('Choose one fixture paragraph.\n' + usage);
    source = readingSource(initialReading(), values.fixture);
  } else if (values.fixture === undefined && positionals.length === 1 && positionals[0].trim()) {
    source = positionals[0].trim();
  } else throw new Error(usage);

  if (!values.demo && (!process.env.OPENAI_API_KEY || process.env.JOURNAL_DEMO === '1'))
    throw new Error('Enable the live tutor with OPENAI_API_KEY and JOURNAL_DEMO unset, or pass --demo for scripted examples.');

  const tutor = values.demo ? demoTutor : tutorTurn;
  const prompts: string[] = [];
  for (const format of openFormat.options) {
    const ctx: TurnContext = {
      trigger: 'practice', surface: 'Daily mix', source, exerciseForms: ['open'], requestedOpenFormat: format,
      message: 'Make one open-writing card grounded in the supplied passage using the requested format.',
      tutorHistory: [], chatHistory: [], saved: [],
    };
    const { action } = validateTurn('practiceGen', await tutor(ctx), ctx);
    if (!action?.exercise) throw new Error('The tutor offered no ' + format + ' card for this source.');
    prompts.push(action.exercise.prompt.replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>'));
  }

  console.log(values.demo ? 'Scripted demo tutor' : 'Live tutor · ' + TUTOR_MODEL);
  console.log('\n' + source + '\n');
  console.log('| ' + openFormat.options.join(' | ') + ' |');
  console.log('| --- | --- | --- |');
  console.log('| ' + prompts.join(' | ') + ' |');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
