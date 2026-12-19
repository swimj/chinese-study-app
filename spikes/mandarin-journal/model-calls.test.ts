import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { z } from 'zod';
import { journalRunner } from './agent-activity.ts';
import { guideCapture } from './capture-guide.ts';
import { judgeImport } from './import-judge.ts';
import { modelCalls, type Fields, type Call } from './model-calls.ts';
import { situations, type SituationName } from './situations/index.ts';
import { friendTurn, runSituation, type TurnContext } from './tutor.ts';

// Inspect the expressions before JSON.stringify or a broad return annotation
// erases optional fields. A fixture can't tell us what else a spread can send.
const root = import.meta.dirname;
const config = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
const { options, fileNames } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram(fileNames, options);
const checker = program.getTypeChecker();

function find<T extends ts.Node>(scope: ts.Node, matches: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  function visit(node: ts.Node) {
    if (matches(node)) found.push(node);
    node.forEachChild(visit);
  }
  visit(scope);
  return found;
}

function declaration(file: string, name: string) {
  const source = program.getSourceFile(join(root, file + '.ts'))!;
  const match = checker.resolveName(name, source, ts.SymbolFlags.Value | ts.SymbolFlags.Type, false)?.declarations?.[0];
  assert.ok(match, file + ' missing ' + name);
  return match;
}

function args(scope: ts.Node, call: string) {
  const matches = find(scope, ts.isCallExpression).filter(node => node.expression.getText() === call);
  assert.equal(matches.length, 1, scope.getSourceFile().fileName + ' expected one ' + call);
  return matches[0].arguments;
}

function fields(type: ts.Type, prefix = ''): string[] {
  if (type.isUnion()) {
    const members = type.types.filter(t => !(t.flags & ts.TypeFlags.Undefined));
    return members.flatMap(t => members.length > 1 && t.flags & ts.TypeFlags.Null ? [] : fields(t, prefix));
  }
  if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Never)) return [];
  if (checker.isArrayType(type) || checker.isTupleType(type)) return fields(type.getNumberIndexType()!, prefix);
  if (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
    const entries = type.getStringIndexType();
    if (entries) return fields(entries, prefix);
    if (!type.getProperties().length) return [prefix];
    return type.getProperties().flatMap(p => fields(checker.getTypeOfSymbol(p), prefix ? prefix + '.' + p.name : p.name));
  }
  return [prefix];
}

function shape(node: ts.Node) {
  return fields(checker.getTypeAtLocation(node));
}

function listed(map: Fields, prefix = ''): string[] {
  return Object.entries(map).flatMap(([key, value]) => {
    const path = key === '$' ? prefix : prefix ? prefix + '.' + key : key;
    return typeof value === 'string' ? [path] : listed(value, path);
  });
}

function check(label: string, actual: string[], expected: string[]) {
  const sent = new Set(actual), documented = new Set(expected);
  const errors = [
    ...[...sent].filter(k => !documented.has(k)).map(k => label + ' unlisted ' + k),
    ...[...documented].filter(k => !sent.has(k)).map(k => label + ' stale ' + k),
  ];
  if (errors.length) assert.fail(errors.join('\n'));
}

// TurnContext describes just role, text and source. Check the records that
// actually go into both history windows before that narrowing, too.
function includeChatHistory(input: string[]) {
  if (!input.includes('recentChatTurns.text')) return;
  const journal = program.getSourceFile(join(root, 'journal.ts'))!;
  for (const turn of args(journal, 'thread.turns.push'))
    input.push(...shape(turn).map(k => 'recentChatTurns.' + k));
}

function builderFields(name: SituationName) {
  const registry = declaration('situations/index', 'situations');
  const entry = checker.getTypeAtLocation(registry).getProperty(name)!.valueDeclaration!;
  assert.ok(ts.isShorthandPropertyAssignment(entry));
  const symbol = checker.getShorthandAssignmentValueSymbol(entry)!;
  const situation = checker.getAliasedSymbol(symbol).valueDeclaration!;
  const builder = find(situation, ts.isMethodDeclaration).find(m => m.name.getText() === 'buildInput') ??
    find(situation, ts.isPropertyAssignment).find(p => p.name.getText() === 'buildInput')!.initializer;
  const signature = checker.getTypeAtLocation(builder).getCallSignatures()[0];
  const input = fields(signature.getReturnType());
  includeChatHistory(input);
  // Some source strings carry another serialized object.
  if (input.includes('recentTutorTurns.text'))
    input.push(...shape(declaration('journal', 'Message')).map(k => 'recentTutorTurns.' + k));
  if (name === 'ask' || name === 'feedback') {
    const context = declaration('journal', name === 'ask' ? 'resolveReference' : 'feedbackContext');
    for (const call of find(context, ts.isCallExpression).filter(c => c.expression.getText() === 'JSON.stringify'))
      input.push(...shape(call.arguments[0]).map(k => 'source.' + k));
  }
  return input;
}

function schemaFields(node: ts.Node) {
  const schema = checker.getTypeAtLocation(node);
  return fields(checker.getTypeOfSymbol(schema.getProperty('_output')!));
}

const otherCalls = {
  friendTurn: 'tutor', guideCapture: 'capture-guide', judgeImport: 'import-judge', curate: 'curation-report',
  runModel: 'lookup-experiment/models', judgeReaderGrowth: 'reader-growth', apiJudge: 'reader-gloss-report',
  decideReaderCard: 'reader-decision', runRecallShadow: 'recall-shadow-provider',
} satisfies Record<Exclude<keyof typeof modelCalls, SituationName>, string>;

for (const name of Object.keys(otherCalls) as (keyof typeof otherCalls)[]) {
  test(name + ' request and response', () => {
    const spec: Call = modelCalls[name];
    const scope = declaration(otherCalls[name], name);
    if (name === 'decideReaderCard' || name === 'runRecallShadow') {
      const [, , options, state] = args(scope, 'runNativeDecision');
      check(name + ' input', [...shape(state).map(k => 'state.' + k), ...shape(options).map(k => 'options.' + k)], listed(spec.input));
      const provider = 'lookup-experiment/decision-provider';
      check(name + ' output', schemaFields(declaration(provider, 'nativeEnvelope')), listed(spec.output));
      if (name === 'runRecallShadow')
        check(name + ' binary output', schemaFields(declaration(provider, 'openAIEnvelope')), listed(modelCalls[name].binaryOutput));
      return;
    }
    const input = shape(args(scope, 'JSON.stringify')[0]);
    includeChatHistory(input);
    // A structurally wider batch can pass through the Judge parameter intact.
    if (name === 'apiJudge') {
      const batch = args(declaration(otherCalls[name], 'reviewGlosses'), 'judge')[0];
      check(name + ' batch input', shape(batch), listed(spec.input));
    }
    check(name + ' input', input, [...listed(spec.input), ...listed(spec.photo?.input ?? {}).filter(k => k !== 'image')]);
    if (name === 'friendTurn' || name === 'guideCapture' || name === 'judgeImport') return; // SDK below
    const schema = args(scope.getSourceFile(), 'z.toJSONSchema')[0];
    check(name + ' output', schemaFields(schema), listed(spec.output));
  });
}

for (const name of Object.keys(situations) as SituationName[]) {
  test(name + ' builder', () => {
    const spec: Call = modelCalls[name];
    check(name + ' input', builderFields(name), [
      ...listed(spec.input), ...listed(spec.photo?.input ?? {}).filter(k => k !== 'image'),
      ...listed(spec.openWriting?.input ?? {}),
    ]);
  });
}

function outputFields(schema: z.core.JSONSchema._JSONSchema, path = ''): string[] {
  assert.ok(typeof schema === 'object' && !schema.$ref);
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (alternatives) return alternatives.flatMap(option => option.type === 'null' ? [] : outputFields(option, path));
  if (schema.properties && Object.keys(schema.properties).length) return Object.entries(schema.properties).flatMap(([key, child]) =>
    outputFields(child, path ? path + '.' + key : key));
  if (schema.items && !Array.isArray(schema.items)) return outputFields(schema.items, path);
  return [path];
}

// Reach the actual SDK boundary, including the image part outside the JSON.
// Populate optional branches together so an undefined fixture can't hide a key.
test('serialized SDK messages, tools and selected schemas', async t => {
  const stopped = new Error('captured');
  type Agent = { tools: { name: string }[]; outputType: z.ZodObject | 'text' };
  type Message = string | { content: [{ text: string }, { type: string; image: string }] }[];
  let received: { agent: Agent; message: Message };
  t.mock.method(journalRunner, 'run', async (agent: Agent, message: Message) => {
    received = { agent, message };
    throw stopped;
  });
  const image = Buffer.from('synthetic');
  const focus = { x: 0, y: 0, width: 1, height: 1 };
  const text = '等';
  const captureTask = { intent: 'custom' as const, question: 'Why?', response: text };
  const openWriting = { material: 'fresh' as const, reading: true, recentPrompts: [text], preferences: [{ description: text, daysAgo: 1 }] };
  const chatTurn = { id: '1', text, role: 'user' as const, source: text };
  const tutorTurn = {
    ...chatTurn, kind: 'observation', sourceLabel: text, reference: { kind: 'reading', id: '1', label: text, quote: text, threadId: '1' },
    wordIntakeId: '1', wordRequestId: '2', lookingInto: '1', attachmentId: '1', focus, captureKind: 'photo',
    captureIntent: 'custom', captureOriginId: '1', captureQuestionId: '2', captureResolved: true,
  };
  const base: TurnContext = {
    trigger: 'ask', surface: 'chat', message: text, source: text, topic: text, saved: [],
    chatHistory: [chatTurn], tutorHistory: [tutorTurn], recentReadings: [text], learnerRequests: [{ title: text, detail: text, message: text }],
    captureFollowUp: { text, question: text, previousReply: text }, reflectionTurns: [{ id: '1', role: 'user', text }],
    externalMoment: { title: text, forms: [text], learnerQuote: text, difficulty: text, tutorFeedback: text, explicitSave: true },
    wordIntake: { text, context: text, history: [], localWords: [] },
    admission: { origin: 'lookup', forms: [], sent: text, context: text, replies: [], explanation: text, explicit: true },
    notice: { kind: 'answer', text, respondingTo: text, tutorSaid: text, intended: [], knownInText: [],
      exercise: { prompt: text, reference: text, explanation: text } },
    media: { term: text, candidates: [], anchor: { id: '1', kind: 'word' } },
    retryTarget: text, previousPrompts: [text], callbackAvailable: true,
    reveal: { prompt: text, expected: text, explanation: text, targets: [], encounter: text },
    writer: { focus: text, earlierTeaching: text }, preparationRetry: { step: 'exercise', reason: text, rejectedDraft: text },
    difficulty: text, compareForms: [], taughtWith: [], exerciseForms: ['choice'], requestedOpenFormat: 'express',
    choiceContrast: { target: text, confusedForms: [] },
    practiceWord: { title: text, pinyin: text, meaning: text, example: text, translation: text },
    teach: { form: text, gloss: text, pinyin: text },
    contrastLesson: { forms: ['只', '只是'], onlyFirstMet: false, encounter: text, focus: text, previousPrompts: [] },
    correctionLesson: { form: text, relatedForms: [], line: text, flawedForm: text, note: text, previousPrompts: [] },
    refresh: { form: text, gloss: text, pinyin: text, previousPrompts: [], taughtWith: [] },
    reminder: { focus: text, forms: [], teaching: text, encounter: text },
    wordVariant: { form: text, original: { prompt: text, explanation: text }, previousPrompts: [] },
  };
  async function inspect(name: keyof typeof modelCalls, run: Promise<unknown>, variant?: 'photo' | 'openWriting') {
    await assert.rejects(run, error => error === stopped);
    const { agent, message } = received;
    const spec: Call = modelCalls[name];
    const extra = variant && spec[variant];
    const label = name + (variant ? ' ' + variant : '');
    const data: Record<string, unknown> = JSON.parse(typeof message === 'string' ? message : message[0].content[0].text);
    if ('recentChatTurns' in data) assert.deepEqual(data.recentChatTurns, [chatTurn], label + ' recentChatTurns');
    if ('recentTutorTurns' in data) assert.deepEqual(data.recentTutorTurns, [tutorTurn], label + ' recentTutorTurns');
    const keys = Object.keys(data);
    if (typeof message !== 'string') {
      assert.equal(message.length, 1, label + ' messages');
      assert.equal(message[0].content.length, 2, label + ' image parts');
      const part = message[0].content[1];
      assert.equal(part.type, 'input_image');
      assert.equal(part.image, 'data:image/jpeg;base64,' + image.toString('base64'));
      keys.push('image');
    }
    check(label + ' input', keys, Object.keys({ ...spec.input, ...extra?.input }));
    check(label + ' tools', agent.tools.map(tool => tool.name), spec.tools ?? []);
    const output = agent.outputType === 'text' ? ['text'] : outputFields(z.toJSONSchema(agent.outputType));
    check(label + ' output', output, [...listed(spec.output), ...listed(extra?.output ?? {})]);
  }
  for (const name of Object.keys(situations) as SituationName[]) {
    const trigger = name === 'practiceGen' ? 'practice' : name === 'feedback' ? 'answer' : name;
    const input: TurnContext = { ...base, trigger, captureTask: name === 'guidedAsk' ? captureTask : undefined };
    await inspect(name, runSituation(name, input));
    if (name === 'ask' || name === 'guidedAsk' || name === 'capture')
      await inspect(name, runSituation(name, { ...input, image, focus, captureTask: name === 'ask' ? undefined : captureTask }), 'photo');
  }
  await inspect('practiceGen', runSituation('practiceGen', { ...base, trigger: 'practice', openWriting }), 'openWriting');
  for (const kind of ['recall', 'revision'])
    await inspect('feedback', runSituation('feedback', { ...base, trigger: 'miss', source: JSON.stringify({ kind }) }));
  await inspect('friendTurn', friendTurn(base));
  await inspect('judgeImport', judgeImport({ title: text, paragraphs: [text] }));
  const dir = mkdtempSync(join(tmpdir(), 'guide-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const attachmentId = 'a'.repeat(64);
  const storage = join(dir, 'journal');
  mkdirSync(storage + '.attachments');
  writeFileSync(join(storage + '.attachments', attachmentId + '.jpg'), image);
  await inspect('guideCapture', guideCapture({ kind: 'phrase', text }, 'live', storage));
  await inspect('guideCapture', guideCapture({ kind: 'photo', text, attachmentId, focus }, 'live', storage), 'photo');
});
