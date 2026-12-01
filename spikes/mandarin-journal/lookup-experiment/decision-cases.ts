import { readFileSync } from 'node:fs';
import { createReaderCatalog, type ReaderSense } from '../reader-catalog.ts';
import type { ReaderOccurrence } from '../reader-sense.ts';
import { cases as lookupCases } from './cases.ts';
import { senseCases } from './sense-cases.ts';

type CandidatesSource = 'sample-catalog' | 'sample-catalog-subset' | 'authored';
type OccurrenceSource =
  | { occurrence: 'sense-cases' | 'lookup-cases'; sourceCaseId: string }
  | { occurrence: 'authored'; sourceCaseId?: never };

export type DecisionCase = {
  id: string;
  occurrence: ReaderOccurrence;
  candidates: readonly ReaderSense[];
  expectedSenseId: string | null;
  expectedUnit: boolean;
  provenance: OccurrenceSource & {
    candidates: CandidatesSource;
    senseLabel: 'retained' | 'authored';
    unitLabel: 'authored';
  };
  senseRationale: string;
  unitRationale: string;
};

// Judge the exact lexical boundaries independently from the available inventory.
// Conventional sayings and grammatical items can be units. For this experiment,
// a quoted graph counts as an intact focus even when the passage cannot resolve a
// reading. The unit labels are provisional editorial judgments.
const retainedUnitLabels: Readonly<Record<string, [boolean, string]>> = {
  newsstand: [true, '报刊亭 names a single object.'],
  'second-return': [true, 'The second 还 is the verb for returning the umbrella.'],
  'first-still': [true, 'The first 还 is the continuing-state adverb modifying 没还.'],
  also: [true, '还 independently marks the additional skill.'],
  foam: [true, '泡沫 is the noun for the suds.'],
  bubble: [true, '泡沫 is the noun for the inflated valuation.'],
  'missing-bubble': [true, '泡沫 still names a financial bubble when that sense is absent from the catalog.'],
  'cannot-bear': [true, '不堪 is the predicate taking 重负.'],
  extremely: [true, '不堪 follows and intensifies 疲惫.'],
  compound: [false, 'The focus cuts off 危 from the lexical unit 垂危.'],
  degree: [true, '有所 makes a recognizable degree contribution to 改善.'],
  grant: [false, '授与 is the verb for granting; the focus includes only its final character.'],
  saying: [true, 'The complete conventional saying explains how the scheme backfired.'],
  ambiguous: [true, 'The quote contains the complete written form 还. Its reading is unresolved.'],
};

const retainedCases = senseCases.map((source): DecisionCase => {
  const unit = retainedUnitLabels[source.id];
  if (!unit) throw new Error('Missing unit label for retained sense case ' + source.id);
  const [expectedUnit, unitRationale] = unit;
  return {
    id: source.id,
    occurrence: source.occurrence,
    candidates: source.candidates,
    expectedSenseId: source.expected,
    expectedUnit,
    provenance: {
      occurrence: 'sense-cases', sourceCaseId: source.id,
      candidates: source.id === 'missing-bubble' ? 'sample-catalog-subset' : 'sample-catalog',
      senseLabel: 'retained', unitLabel: 'authored',
    },
    senseRationale: source.intent,
    unitRationale,
  };
});

const sampleCatalog = createReaderCatalog(JSON.parse(
  readFileSync(new URL('./sense-catalog.sample.json', import.meta.url), 'utf8'),
));

// Editorial learner labels for real headwords in the frozen CC-CEDICT extract.
// These represent a one-sense catalog snapshot for each spelling.
const authoredCatalog = createReaderCatalog([
  { wordId: 'decision/螺丝刀', forms: ['螺丝刀'], pinyin: 'luósīdāo', senses: [
    { senseId: 'decision/螺丝刀/tool', label: 'screwdriver', notes: ['The tool used to turn screws.'] },
  ] },
  { wordId: 'decision/研究生', forms: ['研究生'], pinyin: 'yánjiūshēng', senses: [
    { senseId: 'decision/研究生/student', label: 'graduate student' },
  ] },
  { wordId: 'decision/报刊', forms: ['报刊'], pinyin: 'bàokān', senses: [
    { senseId: 'decision/报刊/publications', label: 'newspapers and periodicals' },
  ] },
  { wordId: 'decision/车票', forms: ['车票'], pinyin: 'chēpiào', senses: [
    { senseId: 'decision/车票/ticket', label: 'bus or train ticket' },
  ] },
]);

function markedOccurrence(marked: string): ReaderOccurrence {
  const parts = /^([^【】]*)【([^【】]+)】([^【】]*)$/u.exec(marked);
  if (!parts) throw new Error('Expected exactly one marked decision occurrence');
  const [, before, span, after] = parts;
  return { text: before + span + after, start: before.length, end: before.length + span.length };
}

function lookupOccurrence(id: string, focus?: string): ReaderOccurrence {
  const source = lookupCases.find(source => source.id === id);
  if (!source) throw new Error('Unknown lookup case ' + id);
  const { text, start, end } = source;
  if (focus === undefined) return { text, start, end };
  const focusStart = text.lastIndexOf(focus, start);
  const focusEnd = focusStart + focus.length;
  if (focusStart < 0 || focusEnd < end) throw new Error('Decision focus must cover original lookup ' + id);
  return { text, start: focusStart, end: focusEnd };
}

type CaseLabels = Pick<DecisionCase, 'id' | 'expectedSenseId' | 'expectedUnit' | 'senseRationale' | 'unitRationale'>;

function authoredCase(
  labels: CaseLabels,
  passage: { marked: string } | { lookupCaseId: string; focus?: string },
  source: { from: 'authored' | 'sample-catalog' } | { from: 'sample-catalog-subset'; senseId: string },
): DecisionCase {
  const occurrence = 'marked' in passage ? markedOccurrence(passage.marked) : lookupOccurrence(passage.lookupCaseId, passage.focus);
  const origin: OccurrenceSource = 'marked' in passage
    ? { occurrence: 'authored' }
    : { occurrence: 'lookup-cases', sourceCaseId: passage.lookupCaseId };
  const form = occurrence.text.slice(occurrence.start, occurrence.end);
  const all = (source.from === 'authored' ? authoredCatalog : sampleCatalog).sensesFor(form);
  const candidates = source.from === 'sample-catalog-subset' ? all.filter(sense => sense.senseId === source.senseId) : all;
  if (!candidates.length || (labels.expectedSenseId !== null && !candidates.some(sense => sense.senseId === labels.expectedSenseId))) {
    throw new Error('Missing decision case candidate for ' + labels.id);
  }
  return {
    ...labels, occurrence, candidates,
    provenance: { ...origin, candidates: source.from, senseLabel: 'authored', unitLabel: 'authored' },
  };
}

export const decisionCases: readonly DecisionCase[] = [
  ...retainedCases,
  authoredCase({
    id: 'only-foam-fit', expectedSenseId: '泡沫/0', expectedUnit: true,
    senseRationale: 'The washing machine has produced visible suds.',
    unitRationale: '泡沫 is the subject of 溢出来, the substance coming out of the machine.',
  }, { marked: '打开洗衣机一看，【泡沫】都溢出来了。' }, { from: 'sample-catalog-subset', senseId: '泡沫/0' }),
  authoredCase({
    id: 'only-degree-cross-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The degree construction in the candidate has no role in this statement about lacking documents.',
    unitRationale: '有 finishes 没有, and 所 begins 所需.',
  }, { marked: '我没【有所】需的证件，只好改天再来。' }, { from: 'sample-catalog' }),
  authoredCase({
    id: 'only-droop-fit', expectedSenseId: '垂/0', expectedUnit: true,
    senseRationale: 'The ends of the string hang downward.',
    unitRationale: '垂 is the verb, followed by the directional complement 下来.',
  }, { marked: '她在门梁上搭了根红绳，两端【垂】了下来。' }, { from: 'sample-catalog' }),
  authoredCase({
    id: 'only-screwdriver-tool', expectedSenseId: 'decision/螺丝刀/tool', expectedUnit: true,
    senseRationale: 'This is the tool used to repair the drawer.',
    unitRationale: 'The whole compound names the tool.',
  }, { lookupCaseId: 'probe-concrete-tool' }, { from: 'authored' }),
  authoredCase({
    id: 'only-screwdriver-drink', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'This is the cocktail made with orange juice and vodka.',
    unitRationale: 'The same complete spelling is used as the beverage name, counted in cups.',
  }, { marked: '她在酒吧点了两杯【螺丝刀】，橙汁加伏特加的那种。' }, { from: 'authored' }),
  authoredCase({
    id: 'only-grad-student-fit', expectedSenseId: 'decision/研究生/student', expectedUnit: true,
    senseRationale: 'The people doing the recording are graduate students in the department.',
    unitRationale: '研究生 is the subject noun.',
  }, { lookupCaseId: 'probe-grad-student', focus: '研究生' }, { from: 'authored' }),
  authoredCase({
    id: 'only-grad-student-cross-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The sentence is about studying the origins of life.',
    unitRationale: '研究 is the verb and 生 starts 生命, part of its object.',
  }, { lookupCaseId: 'probe-study-life', focus: '研究生' }, { from: 'authored' }),
  authoredCase({
    id: 'only-return-fit', expectedSenseId: 'return', expectedUnit: true,
    senseRationale: '还 is huán, to give back the umbrella.',
    unitRationale: '还 is the verb, with the previously mentioned umbrella as its understood object.',
  }, { lookupCaseId: 'kiosk-return' }, { from: 'sample-catalog-subset', senseId: 'return' }),
  authoredCase({
    id: 'only-return-wrong-reading', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The advertisement is still on the glass. The adverb is hái.',
    unitRationale: '还 independently modifies 贴着 even when the catalog lacks its reading.',
  }, { lookupCaseId: 'kiosk-still' }, { from: 'sample-catalog-subset', senseId: 'return' }),
  authoredCase({
    id: 'only-publications-fit', expectedSenseId: 'decision/报刊/publications', expectedUnit: true,
    senseRationale: 'The library has ordered several kinds of newspapers and periodicals.',
    unitRationale: '报刊 heads the object noun phrase.',
  }, { marked: '图书馆订购了几十种【报刊】。' }, { from: 'authored' }),
  authoredCase({
    id: 'only-publications-inside-kiosk', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The noun phrase names the kiosk. 报刊 contributes to that compound as its modifier.',
    unitRationale: 'The focus omits 亭, the head of the compound that names the object in the passage.',
  }, { lookupCaseId: 'kiosk-newsstand', focus: '报刊' }, { from: 'authored' }),
  authoredCase({
    id: 'only-ticket-fit', expectedSenseId: 'decision/车票/ticket', expectedUnit: true,
    senseRationale: 'The reader is told to have their passenger ticket ready to board.',
    unitRationale: '车票 is the object of 拿好.',
  }, { lookupCaseId: 'probe-ticket' }, { from: 'authored' }),
  authoredCase({
    id: 'only-ticket-cross-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The paperwork is proof of a vehicle purchase.',
    unitRationale: '车 belongs to 购车 and 票 begins 票据.',
  }, { marked: '工作人员核对了购【车票】据，发现上面少了一个公章。' }, { from: 'authored' }),
];

// Each pair uses the same occurrence and the same distractors. Only the
// restored menu contains the contextual sense. Neither prompt sees the labels below.
function missingSensePair(
  id: string, marked: string, candidates: readonly ReaderSense[], neededId: string,
  unitRationale: string, senseRationale: string,
): DecisionCase[] {
  const occurrence = markedOccurrence(marked);
  const missing = candidates.filter(s => s.senseId !== neededId);
  if (missing.length < 2 || missing.length !== candidates.length - 1) throw new Error('Invalid missing-sense menu ' + id);
  const shared = { occurrence, expectedUnit: true, unitRationale, senseRationale,
    provenance: { occurrence: 'authored', candidates: 'authored', senseLabel: 'authored', unitLabel: 'authored' } as const };
  return [
    { ...shared, id: id + '-missing', candidates: missing, expectedSenseId: null },
    { ...shared, id: id + '-restored', candidates, expectedSenseId: neededId },
  ];
}

function menuSense(word: string, pinyin: string, sense: string, label: string): ReaderSense {
  return { wordId: word + '/' + pinyin, senseId: word + '/' + sense, pinyin, label };
}

export const missingSenseCases: readonly DecisionCase[] = [
  ...missingSensePair('comparative-hai', '新尺子比旧尺子【还】短两厘米。', [
    ...sampleCatalog.sensesFor('还'), menuSense('还', 'hái', 'even', 'even, to a greater degree in a comparison'),
  ], '还/even', '还 modifies the comparative adjective 短.',
  'The new ruler is even shorter than the old one by two centimeters. 还 intensifies the comparison.'),
  ...missingSensePair('approve-motion', '理事会以七票赞成、两票反对【通过】了这份提案。', [
    menuSense('通过', 'tōngguò', 'traverse', 'pass through or traverse a place'),
    menuSense('通过', 'tōngguò', 'approve', 'adopt or approve a proposal or resolution'),
    menuSense('通过', 'tōngguò', 'means', 'by means of, through a channel or intermediary'),
  ], '通过/approve', '通过 takes the proposal as its direct object.',
  'The vote tally identifies a formal decision to adopt the proposal.'),
  ...missingSensePair('invent-excuse', '他怕被责怪，临时【编】了个借口，说末班车提前走了。', [
    menuSense('编', 'biān', 'invent', 'make up or fabricate a story or excuse'),
    menuSense('编', 'biān', 'compile', 'compile or edit existing material into a collection'),
    menuSense('编', 'biān', 'weave', 'weave or braid strands into an object'),
  ], '编/invent', '编 is the verb taking 借口 as its object.',
  'The speaker invents an excuse on the spot to avoid blame.'),
  ...missingSensePair('ball-rebounds', '皮球落到地上，又【弹】了起来。', [
    menuSense('弹', 'tán', 'play', 'play a stringed or keyboard instrument'),
    menuSense('弹', 'dàn', 'projectile', 'a bullet or other projectile'),
    menuSense('弹', 'tán', 'rebound', 'bounce or spring back after contact'),
  ], '弹/rebound', '弹 is the verb of motion, followed by the directional complement 起来.',
  'After touching the ground, the ball bounces back up.'),
];
