import { readFileSync } from 'node:fs';
import { createReaderCatalog, type ReaderSense } from '../src/reading/reader-catalog.ts';
import type { ReaderOccurrence } from '../src/reading/reader-sense.ts';
import { cases as lookupCases } from './cases.ts';
import { senseCases } from './sense-cases.ts';

// One primary difficulty per occurrence keeps the category denominators additive.
// Both the sense and the independent whole-unit labels are provisional editorial judgments.
export const decisionCategories = [
  'word-boundary', 'missing-sense', 'contrasting-senses', 'compound-component',
  'unresolved-reading', 'fixed-expression', 'grammatical-use',
] as const;
export type DecisionCategory = typeof decisionCategories[number];

type CandidatesSource = 'sample-catalog' | 'sample-catalog-subset' | 'authored';
type OccurrenceSource =
  | { occurrence: 'sense-cases' | 'lookup-cases'; sourceCaseId: string }
  | { occurrence: 'authored'; sourceCaseId?: never };

export type DecisionCase = {
  id: string;
  category: DecisionCategory;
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
const retainedLabels: Readonly<Record<string, [category: DecisionCategory, expectedUnit: boolean, rationale: string]>> = {
  newsstand: ['compound-component', true, '报刊亭 names a single object.'],
  'second-return': ['contrasting-senses', true, 'The second 还 is the verb for returning the umbrella.'],
  'first-still': ['contrasting-senses', true, 'The first 还 is the continuing-state adverb modifying 没还.'],
  also: ['grammatical-use', true, '还 independently marks the additional skill.'],
  foam: ['contrasting-senses', true, '泡沫 is the noun for the suds.'],
  bubble: ['contrasting-senses', true, '泡沫 is the noun for the inflated valuation.'],
  'missing-bubble': ['missing-sense', true, '泡沫 still names a financial bubble when that sense is absent from the catalog.'],
  'cannot-bear': ['grammatical-use', true, '不堪 is the predicate taking 重负.'],
  extremely: ['grammatical-use', true, '不堪 follows and intensifies 疲惫.'],
  compound: ['word-boundary', false, 'The focus cuts off 危 from the lexical unit 垂危.'],
  degree: ['grammatical-use', true, '有所 makes a recognizable degree contribution to 改善.'],
  grant: ['word-boundary', false, '授与 is the verb for granting; the focus includes only its final character.'],
  saying: ['fixed-expression', true, 'The complete conventional saying explains how the scheme backfired.'],
  ambiguous: ['unresolved-reading', true, 'The quote contains the complete written form 还. Its reading is unresolved.'],
};

const retainedCases = senseCases.map((source): DecisionCase => {
  const labels = retainedLabels[source.id];
  if (!labels) throw new Error('Missing unit label for retained sense case ' + source.id);
  const [category, expectedUnit, unitRationale] = labels;
  return {
    id: source.id, category,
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

function catalogEntry(form: string, pinyin: string, labels: Record<string, string>) {
  return {
    wordId: form + '/' + pinyin, forms: [form], pinyin,
    senses: Object.entries(labels).map(([id, label]) => ({ senseId: form + '/' + id, label })),
  };
}

// Editorial catalog cards shared across occurrences of the same spelling.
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
  catalogEntry('天才', 'tiāncái', { genius: 'a person of exceptional talent' }),
  catalogEntry('片刻', 'piànkè', { moment: 'a short while, a moment' }),
  catalogEntry('茶叶', 'cháyè', { leaves: 'tea leaves' }),
  catalogEntry('铃', 'líng', { bell: 'bell, a device that makes a ringing sound' }),
  catalogEntry('电池', 'diànchí', { battery: 'battery, electric cell' }),
  catalogEntry('小米', 'xiǎomǐ', { millet: 'millet grain' }),
  catalogEntry('沙', 'shā', { sand: 'sand' }),
  catalogEntry('马', 'mǎ', { horse: 'horse' }),
  catalogEntry('倒', 'dǎo', { fall: 'fall over, topple' }),
  catalogEntry('数', 'shǔ', { count: 'count, enumerate' }),
  catalogEntry('数', 'shù', { number: 'a number or numerical quantity' }),
  catalogEntry('东', 'dōng', { east: 'east, the direction of sunrise' }),
  catalogEntry('乐', 'lè', { joy: 'joy, happiness' }),
  catalogEntry('乐', 'yuè', { music: 'music' }),
  catalogEntry('背黑锅', 'bēi hēiguō', { blame: 'take the blame for someone else' }),
  catalogEntry('打', 'dǎ', { phone: 'make a phone call', inject: 'give or get an injection' }),
  catalogEntry('行', 'háng', { row: 'a row or line of writing' }),
  catalogEntry('行', 'xíng', { okay: 'be all right or acceptable' }),
  catalogEntry('长', 'cháng', { long: 'long in length' }),
  catalogEntry('长', 'zhǎng', { grow: 'grow, increase in size' }),
  catalogEntry('重', 'zhòng', { heavy: 'heavy in weight' }),
  catalogEntry('重', 'chóng', { again: 'again, once more' }),
  catalogEntry('放鸽子', 'fàng gēzi', { standup: 'stand someone up, fail to keep an appointment' }),
  catalogEntry('开夜车', 'kāi yèchē', { work: 'stay up late working or studying' }),
  catalogEntry('一举两得', 'yījǔliǎngdé', { both: 'achieve two ends with one action' }),
  catalogEntry('得', 'děi', { must: 'must, have to' }),
  catalogEntry('过', 'guo', { experience: 'marks having experienced something before' }),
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

type CaseLabels = Pick<DecisionCase, 'id' | 'category' | 'expectedSenseId' | 'expectedUnit' | 'senseRationale' | 'unitRationale'>;

function authoredCase(
  labels: CaseLabels,
  passage: { marked: string } | { lookupCaseId: string; focus?: string },
  source: { from: 'authored' | 'sample-catalog' } | { from: 'sample-catalog-subset'; senseId: string } = { from: 'authored' },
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
    id: 'only-foam-fit', category: 'missing-sense', expectedSenseId: '泡沫/0', expectedUnit: true,
    senseRationale: 'The washing machine has produced visible suds.',
    unitRationale: '泡沫 is the subject of 溢出来, the substance coming out of the machine.',
  }, { marked: '打开洗衣机一看，【泡沫】都溢出来了。' }, { from: 'sample-catalog-subset', senseId: '泡沫/0' }),
  authoredCase({
    id: 'only-degree-cross-boundary', category: 'word-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The degree construction in the candidate has no role in this statement about lacking documents.',
    unitRationale: '有 finishes 没有, and 所 begins 所需.',
  }, { marked: '我没【有所】需的证件，只好改天再来。' }, { from: 'sample-catalog' }),
  authoredCase({
    id: 'only-droop-fit', category: 'word-boundary', expectedSenseId: '垂/0', expectedUnit: true,
    senseRationale: 'The ends of the string hang downward.',
    unitRationale: '垂 is the verb, followed by the directional complement 下来.',
  }, { marked: '她在门梁上搭了根红绳，两端【垂】了下来。' }, { from: 'sample-catalog' }),
  authoredCase({
    id: 'only-screwdriver-tool', category: 'missing-sense', expectedSenseId: 'decision/螺丝刀/tool', expectedUnit: true,
    senseRationale: 'This is the tool used to repair the drawer.',
    unitRationale: 'The whole compound names the tool.',
  }, { lookupCaseId: 'probe-concrete-tool' }, { from: 'authored' }),
  authoredCase({
    id: 'only-screwdriver-drink', category: 'missing-sense', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'This is the cocktail made with orange juice and vodka.',
    unitRationale: 'The same complete spelling is used as the beverage name, counted in cups.',
  }, { marked: '她在酒吧点了两杯【螺丝刀】，橙汁加伏特加的那种。' }, { from: 'authored' }),
  authoredCase({
    id: 'only-grad-student-fit', category: 'word-boundary', expectedSenseId: 'decision/研究生/student', expectedUnit: true,
    senseRationale: 'The people doing the recording are graduate students in the department.',
    unitRationale: '研究生 is the subject noun.',
  }, { lookupCaseId: 'probe-grad-student', focus: '研究生' }, { from: 'authored' }),
  authoredCase({
    id: 'only-grad-student-cross-boundary', category: 'word-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The sentence is about studying the origins of life.',
    unitRationale: '研究 is the verb and 生 starts 生命, part of its object.',
  }, { lookupCaseId: 'probe-study-life', focus: '研究生' }, { from: 'authored' }),
  authoredCase({
    id: 'only-return-fit', category: 'contrasting-senses', expectedSenseId: 'return', expectedUnit: true,
    senseRationale: '还 is huán, to give back the umbrella.',
    unitRationale: '还 is the verb, with the previously mentioned umbrella as its understood object.',
  }, { lookupCaseId: 'kiosk-return' }, { from: 'sample-catalog-subset', senseId: 'return' }),
  authoredCase({
    id: 'only-return-wrong-reading', category: 'contrasting-senses', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The advertisement is still on the glass. The adverb is hái.',
    unitRationale: '还 independently modifies 贴着 even when the catalog lacks its reading.',
  }, { lookupCaseId: 'kiosk-still' }, { from: 'sample-catalog-subset', senseId: 'return' }),
  authoredCase({
    id: 'only-publications-fit', category: 'compound-component', expectedSenseId: 'decision/报刊/publications', expectedUnit: true,
    senseRationale: 'The library has ordered several kinds of newspapers and periodicals.',
    unitRationale: '报刊 heads the object noun phrase.',
  }, { marked: '图书馆订购了几十种【报刊】。' }, { from: 'authored' }),
  authoredCase({
    id: 'only-publications-inside-kiosk', category: 'compound-component', expectedSenseId: 'decision/报刊/publications', expectedUnit: false,
    senseRationale: '报刊 names the newspapers and periodicals sold at the kiosk.',
    unitRationale: 'The focus omits 亭, the head of the compound that names the object in the passage.',
  }, { lookupCaseId: 'kiosk-newsstand', focus: '报刊' }, { from: 'authored' }),
  authoredCase({
    id: 'only-ticket-fit', category: 'word-boundary', expectedSenseId: 'decision/车票/ticket', expectedUnit: true,
    senseRationale: 'The reader is told to have their passenger ticket ready to board.',
    unitRationale: '车票 is the object of 拿好.',
  }, { lookupCaseId: 'probe-ticket' }, { from: 'authored' }),
  authoredCase({
    id: 'only-ticket-cross-boundary', category: 'word-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The paperwork is proof of a vehicle purchase.',
    unitRationale: '车 belongs to 购车 and 票 begins 票据.',
  }, { marked: '工作人员核对了购【车票】据，发现上面少了一个公章。' }, { from: 'authored' }),

  authoredCase({
    id: 'talented-pianist', category: 'word-boundary', expectedSenseId: '天才/genius', expectedUnit: true,
    senseRationale: 'The teacher singles her out for exceptional talent.',
    unitRationale: '天才 is the noun at the end of the predicate.',
  }, { marked: '老师说她是个弹钢琴的【天才】。' }),
  authoredCase({
    id: 'only-tomorrow', category: 'word-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'They can get the goods only tomorrow. Nobody is being called a genius.',
    unitRationale: '天 ends 明天 and 才 modifies 能.',
  }, { marked: '仓库已经锁门了。我们明【天才】能拿到货。' }),
  authoredCase({
    id: 'wait-a-moment', category: 'word-boundary', expectedSenseId: '片刻/moment', expectedUnit: true,
    senseRationale: 'The nurse asks him to wait a short while.',
    unitRationale: '片刻 gives the duration of 等.',
  }, { marked: '护士请他在走廊里等【片刻】，说医生马上就来。' }),
  authoredCase({
    id: 'burn-the-photos', category: 'word-boundary', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The request is to burn the photos onto a disc.',
    unitRationale: '片 ends 照片 and 刻 is the verb for recording them onto the disc.',
  }, { marked: '爸妈的电脑太旧了。请把这些照【片刻】到光盘上寄给他们。' }),

  authoredCase({
    id: 'tea-caddy', category: 'compound-component', expectedSenseId: '茶叶/leaves', expectedUnit: false,
    senseRationale: 'The tea leaves are what the canister holds.',
    unitRationale: '茶叶罐 names the container she opens.',
  }, { marked: '她拧开【茶叶】罐，抓了一小把龙井。' }),
  authoredCase({
    id: 'doorbell', category: 'compound-component', expectedSenseId: '铃/bell', expectedUnit: false,
    senseRationale: '铃 is the bell that rings at the door.',
    unitRationale: '门铃 names the whole device being pressed.',
  }, { marked: '门口贴着一张纸条，上面写着：“宝宝在睡觉，请别按门【铃】。”' }),
  authoredCase({
    id: 'battery-compartment', category: 'compound-component', expectedSenseId: '电池/battery', expectedUnit: false,
    senseRationale: 'The cover gives access to the batteries. The second 电池 names the cells themselves.',
    unitRationale: '电池盖 names the part the reader is asked to slide open.',
  }, { marked: '把遥控器的【电池】盖推开，就能看到里面的两节电池。' }),
  authoredCase({
    id: 'millet-porridge', category: 'compound-component', expectedSenseId: '小米/millet', expectedUnit: false,
    senseRationale: 'Millet is the grain the porridge is made from.',
    unitRationale: '小米粥 names the dish that was cooked.',
  }, { marked: '我给奶奶煮了一锅【小米】粥，她趁热喝了两碗。' }),
  authoredCase({
    id: 'xiaomi-wristband', category: 'missing-sense', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The name refers to the electronics company. A millet-grain card would misidentify it.',
    unitRationale: '小米 is the complete company name used as the subject.',
  }, { marked: '【小米】昨天发布了一款新手环。' }),
  authoredCase({
    id: 'sand-in-sofa', category: 'compound-component', expectedSenseId: null, expectedUnit: false,
    senseRationale: '沙 transcribes a sound in the loanword for sofa. There is no sand involved.',
    unitRationale: '沙发 is the furniture noun.',
  }, { marked: '搬家时，客厅那张【沙】发怎么也抬不进电梯。' }),
  authoredCase({
    id: 'horse-in-motor', category: 'compound-component', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The fan motor has burned out. Its name contributes no horse sense.',
    unitRationale: '马达 is the borrowed noun for the motor.',
  }, { marked: '师傅打开电扇，发现【马】达已经烧坏了。' }),
  authoredCase({
    id: 'landlord', category: 'compound-component', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The renter gives the key back to the landlord. The compass direction would misidentify 东.',
    unitRationale: '房东 is the whole noun for the person receiving the key.',
  }, { marked: '退租那天，我把钥匙交还给了房【东】。' }),

  authoredCase({
    id: 'count-again', category: 'contrasting-senses', expectedSenseId: '数/count', expectedUnit: true,
    senseRationale: 'The first 数 is the act of counting once more, pronounced shǔ.',
    unitRationale: '数 is the verb followed by 了一遍.',
  }, { marked: '我又【数】了一遍，还是原来那个数。' }),
  authoredCase({
    id: 'same-number', category: 'contrasting-senses', expectedSenseId: '数/number', expectedUnit: true,
    senseRationale: 'The second 数 is the number arrived at by counting, pronounced shù.',
    unitRationale: '数 is the noun after 那个.',
  }, { marked: '我又数了一遍，还是原来那个【数】。' }),
  authoredCase({
    id: 'tree-falls', category: 'contrasting-senses', expectedSenseId: '倒/fall', expectedUnit: true,
    senseRationale: 'The tree topples despite the ropes holding it.',
    unitRationale: '倒 is the predicate of the last sentence.',
  }, { marked: '老槐树被风吹得直晃，我们拿绳子拉了半天。结果还是【倒】了。' }),
  authoredCase({
    id: 'soup-poured-out', category: 'contrasting-senses', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The soup gets poured away. This is dào, while the card reads dǎo.',
    unitRationale: '倒 is the verb with the leftover soup as its understood object.',
  }, { marked: '我本想把昨晚剩的汤留到中午，弟弟闻了闻，说味道有点不对。结果还是【倒】了。' }),
  authoredCase({
    id: 'make-the-call', category: 'contrasting-senses', expectedSenseId: '打/phone', expectedUnit: true,
    senseRationale: 'The class monitor asked for a phone call.',
    unitRationale: '打 refers back to the requested action and takes 了.',
  }, { marked: '班长把吴老师的电话号码发给我，让我替大家问个好。我第二天就【打】了。' }),
  authoredCase({
    id: 'get-the-shot', category: 'contrasting-senses', expectedSenseId: '打/inject', expectedUnit: true,
    senseRationale: 'The clinic asked the speaker to get a flu shot.',
    unitRationale: '打 refers back to the requested action and takes 了.',
  }, { marked: '卫生站通知我去接种流感疫苗。我第二天就【打】了。' }),

  authoredCase({
    id: 'bare-le', category: 'unresolved-reading', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'A card bearing the single graph could stand for joy or music.',
    unitRationale: 'The card shows the whole written character.',
  }, { marked: '我翻到一张只写着“【乐】”的字卡，背面也没标拼音。' }),
  authoredCase({
    id: 'bare-xing', category: 'unresolved-reading', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The scrap gives neither a line of text to count nor an example of saying something is OK. Either reading is possible.',
    unitRationale: 'The quoted character is the whole item on the scrap.',
  }, { marked: '纸条只剩半截，上面只有一个“【行】”字。' }),
  authoredCase({
    id: 'two-lines', category: 'unresolved-reading', expectedSenseId: '行/row', expectedUnit: true,
    senseRationale: 'The numeral 两 counts lines of writing, so 行 reads háng.',
    unitRationale: '行 is the measure word for rows of text.',
  }, { marked: '请把最后两【行】字抄在信封背面。' }),
  authoredCase({
    id: 'bare-chang', category: 'unresolved-reading', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The bare character could be cháng for length or zhǎng for growth.',
    unitRationale: 'The entire character is under discussion.',
  }, { marked: '她指着卡片上的“【长】”问我怎么念。卡片背面是空白的。' }),
  authoredCase({
    id: 'growing-taller', category: 'unresolved-reading', expectedSenseId: '长/grow', expectedUnit: true,
    senseRationale: 'The child has grown taller over the summer, so the reading is zhǎng.',
    unitRationale: '长 is the verb before the result 高.',
  }, { marked: '才一个暑假没见，孩子就【长】高了一截。' }),
  authoredCase({
    id: 'bare-zhong', category: 'unresolved-reading', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The teacher explicitly invites both readings of the same character.',
    unitRationale: 'The written character is the entire focus.',
  }, { marked: '老师把“【重】”写在黑板上，让大家分别用两个读音组词。' }),
  authoredCase({
    id: 'heavy-box', category: 'unresolved-reading', expectedSenseId: '重/heavy', expectedUnit: true,
    senseRationale: 'The weight prevents her from lifting the box on her own.',
    unitRationale: '重 is the adjective modified by 太.',
  }, { marked: '她把箱子提了提，说：“太【重】了，我一个人搬不动。”' }),

  authoredCase({
    id: 'missed-appointment', category: 'fixed-expression', expectedSenseId: '放鸽子/standup', expectedUnit: true,
    senseRationale: 'The speaker waited all evening for someone who failed to turn up.',
    unitRationale: 'The entire conventional expression names the broken appointment.',
  }, { marked: '票都买好了，可他又【放鸽子】，让我在剧院门口白等了一晚。' }),
  authoredCase({
    id: 'release-pigeons', category: 'fixed-expression', expectedSenseId: null, expectedUnit: false,
    senseRationale: 'The birds are being let out of their cage. The missed-appointment sense would mislead.',
    unitRationale: 'In this passage 放 is a literal action with 鸽子 as its object.',
  }, { marked: '爷爷养了一棚鸽子。他每天清早都开笼门【放鸽子】，让它们出去飞一圈。' }),
  authoredCase({
    id: 'study-overnight', category: 'fixed-expression', expectedSenseId: '开夜车/work', expectedUnit: true,
    senseRationale: 'He stays up late to study for finals.',
    unitRationale: '开夜车 is the expression for staying up late to work.',
  }, { marked: '为了准备期末考试，他连着好几天【开夜车】复习功课。' }),
  authoredCase({
    id: 'drive-at-night', category: 'fixed-expression', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The driver stops before dark to avoid driving at night. The stored sense describes late-night work or study.',
    unitRationale: '开夜车 has its conventional motoring use here.',
  }, { marked: '山路上没有路灯，我尽量不【开夜车】，天黑前就找地方住宿。' }),
  authoredCase({
    id: 'take-the-blame', category: 'fixed-expression', expectedSenseId: '背黑锅/blame', expectedUnit: true,
    senseRationale: 'Xiao Chen took the blame for the speaker’s mistake with the date.',
    unitRationale: '背黑锅 is the whole expression for bearing someone else’s blame.',
  }, { marked: '明明是我记错了日期，却让小陈替我【背黑锅】，我实在过意不去。' }),
  authoredCase({
    id: 'two-ends', category: 'fixed-expression', expectedSenseId: '一举两得/both', expectedUnit: true,
    senseRationale: 'One commute both saves money and provides exercise.',
    unitRationale: 'The entire four-character saying sums up the two benefits.',
  }, { marked: '骑车上班既省钱又锻炼身体，真是【一举两得】。' }),

  authoredCase({
    id: 'must-run', category: 'grammatical-use', expectedSenseId: '得/must', expectedUnit: true,
    senseRationale: 'The first 得 is děi. Catching the bus requires running faster.',
    unitRationale: 'The modal 得 takes the verb phrase that follows.',
  }, { marked: '我【得】跑得再快一点，才赶得上末班车。' }),
  authoredCase({
    id: 'degree-after-run', category: 'grammatical-use', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'The second 得, pronounced de, introduces the degree complement. The modal card supplies the wrong reading.',
    unitRationale: '得 links 跑 to the description of how fast to run.',
  }, { marked: '我得跑【得】再快一点，才赶得上末班车。' }),
  authoredCase({
    id: 'have-visited', category: 'grammatical-use', expectedSenseId: '过/experience', expectedUnit: true,
    senseRationale: 'The speaker has been to Chengdu before.',
    unitRationale: 'The particle 过 marks experience after 去.',
  }, { marked: '我去【过】成都，可惜没赶上春节。' }),
  authoredCase({
    id: 'spend-the-holiday', category: 'grammatical-use', expectedSenseId: null, expectedUnit: true,
    senseRationale: 'He spent the holiday in Chengdu. The experiential particle does not fit.',
    unitRationale: '过 is the verb taking 春节 as its object.',
  }, { marked: '去年他在成都【过】春节，今年还打算过去。' }),

  ...missingSensePair('hang-up', '电话那头一直没人说话。我等了十秒就【挂】了。', [
    menuSense('挂', 'guà', 'hang', 'hang or suspend an object'),
    menuSense('挂', 'guà', 'end-call', 'hang up, end a phone call'),
    menuSense('挂', 'guà', 'fail', 'fail a course or exam'),
  ], '挂/end-call', '挂 is the verb in the closing sentence.',
  'The speaker ends a silent phone call after waiting ten seconds.'),
  ...missingSensePair('know-neighbors', '我刚搬来，跟这栋楼里的邻居还不【熟】。', [
    menuSense('熟', 'shú', 'cooked', 'cooked through, ready to eat'),
    menuSense('熟', 'shú', 'ripe', 'ripe, fully grown and ready to pick'),
    menuSense('熟', 'shú', 'acquainted', 'well acquainted or familiar with someone'),
  ], '熟/acquainted', '熟 describes the relationship with the neighbors.',
  'The new resident has yet to get to know the neighbors well.'),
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
  const shared = { occurrence, category: 'missing-sense' as const, expectedUnit: true, unitRationale, senseRationale,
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
