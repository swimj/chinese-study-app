import { openWritingEnabled } from './open-writing.ts';
import { demoConditional, demoExternalTriage } from '../tutor/situations/external-triage.ts';
import { demoCapture, requestsCaptureNote } from '../tutor/situations/capture.ts';
import type { NoticedCorrection, RecordedEvent } from '../storage/record.ts';
import { choiceForms } from './contrast.ts';
import { correctionForms } from './noticed-lessons.ts';
import { demoBudgetSign, demoIntake, demoStashGlosses, isDemoWord, screenshotWord } from '../tools/word-intake-demo.ts';
import { demoWordVariant } from '../tools/demo-word-variant.ts';
import { demoContrastLesson } from '../tutor/situations/contrast-lesson.ts';
import { demoCorrectionLesson } from '../tutor/situations/correction-lesson.ts';
import { demoRefresh } from '../tools/demo-refresh.ts';
import { demoAdmission } from '../tutor/situations/admit.ts';
import { demoChatNotice } from '../tutor/situations/chat-notice.ts';
import { demoNotice } from '../tutor/situations/notice.ts';
import { exerciseSchema, type OpenFormat } from '../tutor/situations/core.ts';
import { z } from 'zod';
import type { RevealCard } from '../tutor/situations/reveal.ts';
import type { Beat, BeatPart, TeachTarget } from './teaching.ts';
import type { TurnContext, TutorResult } from '../tutor/tutor.ts';
import { cueParts, repeatsRecall, type Cue } from '../tutor/situations/recall.ts';

export type Card = Cue & {
  id: string;
  kind: 'choice' | 'open' | 'recall';
  /** Present on newly issued open cards. Older journal cards may have no recorded format. */
  format?: OpenFormat;
  choices: string[];
  answer: string;
  /** Expression illustrated by a catalogue choice whose answer is a gloss or caption. */
  expression?: string;
  accepted?: string[];
  explanation: string;
  source: string;
};

export const catalogue = [
  {
    id: 'restore-data',
    kind: 'choice',
    source: 'Word choice · 修理 and 修复',
    prompt: '停电后有些数据损坏了。技术员正在想办法＿＿这些数据。',
    choices: ['修理', '修复'],
    answer: '修复',
    explanation:
      '修复数据 means to restore the damaged data so it can be used again.',
  },
  {
    id: 'step-out',
    expression: '透透气',
    kind: 'choice',
    source: 'Reading · 散场以后',
    prompt: '“我想出去透透气。” What does the speaker want to do?',
    choices: ['Step out for some air.', 'Meet outside to exchange news.'],
    answer: 'Step out for some air.',
    explanation: '出去透透气 can be a short change of scene. The room itself can be perfectly comfortable.',
  },
  {
    id: 'san-chang',
    expression: '散场',
    kind: 'choice',
    source: 'New word · 散场',
    prompt:
      '散场 (sànchǎng) describes an event ending as the audience disperses. Which caption fits 散场以后?',
    choices: ['观众听着开场音乐，陆续找位子。', '观众往出口走，还有人哼着最后一首歌。'],
    answer: '观众往出口走，还有人哼着最后一首歌。',
    explanation: '散场以后 means after the show lets out. The audience is already heading for the exit.',
  },
  {
    id: 'drift-away',
    kind: 'open',
    format: 'express',
    source: 'Free production · Losing your train of thought',
    prompt: 'Tell a friend why the photos are still a mess. You sat down to sort them and got caught up watching videos.',
    choices: [],
    answer: '我本来想整理照片，结果看起视频来了。',
    explanation:
      'The starting intention and the switch to another activity are the point. 做着做着… and 本来想…结果… can both tell that story.',
  },
  {
    id: 'rain-contrast',
    kind: 'choice',
    source: 'Word choice · 尽管 and 就算',
    prompt:
      '天气预报还没出来，没人知道明天会不会下雨。朋友问你要不要取消。你回答：“＿＿明天下雨，我也照样去。”',
    choices: ['尽管', '就算'],
    answer: '就算',
    explanation:
      '就算 takes the rain as a possibility and says your plan holds either way.',
  },
  {
    id: 'fen-xin',
    expression: '分心',
    kind: 'choice',
    source: 'New word · 分心',
    prompt:
      '分心 (fēnxīn) means your attention is pulled away. “我在家容易分心。” Which example illustrates that?',
    choices: ['本来在看书，手机一响，我就去刷消息了。', '专心看完了书，然后按计划休息。'],
    answer: '本来在看书，手机一响，我就去刷消息了。',
    explanation:
      'The interruption draws the reader’s attention away. 分心 describes the shift in attention regardless of whether you get up or stay seated.',
  },
] satisfies Card[];

/** The learner's completed practice, including recognition and cards issued without explicit targets. */
export function practiceHistoryByForm(events: RecordedEvent[]) {
  const byForm = new Map<string, RecordedEvent[]>();
  for (const event of events) {
    if (event.kind !== 'answer' && event.kind !== 'lesson' && event.kind !== 'refresh' && event.kind !== 'reminder') continue;
    const forms = new Set(event.targets);
    if (event.kind === 'lesson' && event.context.correction)
      for (const form of correctionForms(event.context.correction as NoticedCorrection)) forms.add(form);
    if (event.kind === 'reminder') {
      if (Array.isArray(event.context.forms)) for (const form of event.context.forms) forms.add(form);
      else if (typeof event.context.form === 'string') forms.add(event.context.form);
    }
    if (event.kind === 'answer' && (event.context.kind === 'choice' || event.context.kind === 'recall')) {
      const starter = catalogue.find(card => card.kind === 'choice' &&
        (card.id === event.ref || card.prompt === event.context.prompt));
      if (typeof event.context.reference === 'string') {
        const reference = event.context.reference;
        forms.add(reference);
        const choices = event.context.choices ?? starter?.choices;
        if (event.context.kind === 'choice' && Array.isArray(choices) &&
            choiceForms(event.targets[0] ?? reference, reference, choices).length)
          for (const option of choices) forms.add(option.trim());
      }
      if (starter?.expression) forms.add(starter.expression);
    }
    for (const form of forms) {
      const history = byForm.get(form) ?? [];
      history.push(event);
      byForm.set(form, history);
    }
  }
  return byForm;
}

const distraction = /分心|干别的去了|做着做着|distract|sidetrack|drift(?:ed|ing)? (?:off|away)/i;
const freshAir = /透透气|透气|fresh air|breather/i;
const library = /图书馆|library/i;
const concert = /演唱会|散场|哼|concert/i;
const birds = /鸟|鳥|bird|sparrow|麻雀|feeder/i;
const only = /只是在等|只在等|只在|只是|“只”|\bonly\b/i;

function response(reply: string, action: TutorResult['action'] = null): TutorResult {
  return { reply, action };
}

type Exercise = NonNullable<NonNullable<TutorResult['action']>['exercise']>;
function open(format: OpenFormat, prompt: string, answer: string, explanation: string): Exercise {
  return { kind: 'open', format, prompt, answer, explanation, choices: [], accepted: [] };
}
function choice(prompt: string, choices: string[], answer: string, explanation: string): Exercise {
  return { kind: 'choice', prompt, choices, answer, explanation, accepted: [] };
}
function recall(prompt: string, answer: string, explanation: string, accepted: string[] = []): Exercise {
  return { kind: 'recall', prompt, choices: [], answer, explanation, accepted };
}

function cloze(prompt: string, hint: string, translation: string, answer: string, explanation: string, accepted: string[] = []): Exercise {
  return { kind: 'recall', prompt, hint, translation, choices: [], answer, explanation, accepted };
}

type Series = { target?: string; match: RegExp; title: string; introduction: string; exercises: Exercise[] };
const unrelatedReports = cloze(
  '两份报告____。', 'completely unrelated', 'The two reports have nothing to do with each other.',
  '毫不相关', '毫不相关 describes two things with no connection at all.',
);
const unrelatedPowerCut = cloze(
  '水壶坏了，跟停电____。', 'has nothing to do with', 'The kettle broke, but that has nothing to do with the power cut.',
  '毫无关系', '跟停电毫无关系 says the breakdown and the power cut have no connection.',
);
const emptyStation = cloze(
  '这座空荡荡的车站____有点不安。', 'makes people feel', 'The empty station makes people feel a little uneasy.',
  '让人觉得', '让人觉得 describes the feeling the station gives people in general.', ['让人感到', '使人觉得', '令人感到'],
);
const phoneUse = cloze(
  '孩子该不该用手机？我觉得不能____，还得看孩子多大。', 'take too absolute a view of this issue', 'Should children use phones? I don’t think we can take such an absolute view of this issue. It depends on the child’s age.',
  '把这个问题看得太绝对',
  'In 把…看得太绝对, 把 introduces the issue and 看得太绝对 says you take too rigid a view of it.',
  ['把这事看得太绝对'],
);
const questionPoint = '可不可以 already asks a yes/no question, so the final 吗 is redundant.';
const tomorrowRequest = '我可不可以明天再交吗？';
const series: Series[] = [
  {
    match: /级别.*档次|档次.*级别/, title: '级别 vs 档次', introduction: 'Compare rank and quality.',
    exercises: [
      choice('暴雨预警从黄色升为橙色，预警____提高了。', ['级别', '档次'], '级别',
        '级别 marks an official level on a scale. 档次 suggests a tier of quality or price.'),
      choice('从平价到高端，这家店各种____的家具都有。', ['级别', '档次'], '档次',
        '档次 describes tiers of price and quality here. 级别 fits a formal ranking.'),
    ],
  },
  {
    target: '挪', match: /^挪$|挪一下/, title: 'Move something over', introduction: 'Shift an object a little.',
    exercises: [cloze('请把箱子往左____一点。', 'move', 'Please move the box a little to the left.', '挪',
      '挪 means shifting the box a short distance.')],
  },
  {
    match: demoConditional,
    title: 'Making a backup plan', introduction: 'A friend has two plans for meeting up.',
    exercises: [open('question', '朋友说：“要是雨停了，咱们就在公园见，不然就去图书馆。” 现在外面还在下雨。你会去哪儿找朋友？为什么？',
      '我去图书馆，因为雨还没停。', 'The park plan depends on the rain stopping. The library is the backup plan.')],
  },
  {
    match: /ask(?:ing)? permission|请求许可/i,
    title: 'Asking permission', introduction: 'You want to explain an idea to your Mandarin tutor.',
    exercises: [open('express', 'Ask your tutor if you can explain your idea in English first.',
      '我可以先用英文说吗？', 'Ask permission to switch languages before explaining your idea.')],
  },
  {
    match: /窗台上搁着半杯茶/,
    title: 'Signs of life at the kiosk', introduction: 'Picture the shuttered kiosk on the morning its window opens.',
    exercises: [
      open('question',
        '关了三年的报刊亭今天开着窗，里面有人敲敲打打，窗台上还有半杯茶。哪一点最让你觉得有人回来了？为什么？',
        '我觉得是那半杯茶，好像刚才还有人坐在那儿喝茶呢。',
        'Pick a detail and say what it suggests to you.'),
      open('express',
        'Tell a neighbor why you think someone has been back inside the old kiosk. You found its window open with half a cup of tea on the sill.',
        '报刊亭里好像有人来过，窗户开着，窗台上还有人没喝完的茶。',
        'Give the neighbor a reason for your hunch.'),
      open('revise',
        'The old kiosk window is open again. Make “喂！你在里面干什么？” sound like friendly curiosity.',
        '您好，听见里面有动静，我有点好奇，您这是在忙什么呢？',
        'A greeting or an explanation of why you stopped can make the question feel friendly.'),
    ],
  },
  {
    match: /没带伞就拿一把/,
    title: 'Borrowing an umbrella', introduction: 'Help a neighbor use the umbrellas outside the kiosk.',
    exercises: [
      open('revise',
        'The sign on an umbrella bucket reads “借走的伞必须归还。” Make it sound welcoming to someone caught in the rain.',
        '忘带伞了？拿一把吧，下次路过再还就好。',
        'Invite people to borrow an umbrella and let them know how to return it.'),
      open('question',
        '亭子外有一桶旧伞，路过的人可以借。要是你在桶上留张纸条，你想让借伞的人知道什么？',
        '下雨就拿一把，等天晴了，路过的时候放回来就行。',
        'Decide what would help a passerby feel comfortable borrowing one.'),
      open('express',
        'A neighbor sees the umbrella bucket at the kiosk. Let her know she can take one now and bring it back when it’s convenient.',
        '这桶里的伞都能借，你先拿一把用吧，哪天顺路再放回来。',
        'An invitation and a relaxed return time help her understand the arrangement.'),
    ],
  },
  {
    match: /门口却没人急着走/,
    title: 'One more song', introduction: 'The concert is over and people are still singing by the door.',
    exercises: [
      open('express',
        'Your friend is ready to leave the concert. Tell them you’d like to stay and sing with the people outside a little longer.',
        '等会儿再走吧，我还想跟大家一起唱一会儿。',
        'Let your friend know what is keeping you there.'),
      open('question',
        '演唱会结束了，门口的人还在一起哼歌。你会留下来跟着唱，还是先走？为什么？',
        '我想再待一会儿，跟不认识的人一起唱歌，感觉挺特别的。',
        'Explain what would make you stay or leave.'),
      open('revise',
        'People outside the concert have started humming. Make “接着唱，别停！” sound like an invitation to sing together.',
        '要不要再一起唱一段？我还没唱够呢。',
        'Inviting people to join you leaves them room to decide.'),
    ],
  },
  {
    match: /责任分配/, title: 'Sharing responsibilities', introduction: 'Describe how the team divides up its work.',
    exercises: [recall('How responsibilities are divided among team members.', '责任分配',
      '责任分配 describes who takes responsibility for each part of a job.', ['分工'])],
  },
  {
    match: /毫不相关/, title: 'Describing a connection', introduction: 'Try describing how two reports relate.',
    exercises: [unrelatedReports],
  },
  {
    match: /毫无关系/, title: 'Ruling out a connection', introduction: 'Say whether the two events were connected.',
    exercises: [unrelatedPowerCut],
  },
  {
    match: /让人觉得/, title: 'Describing an impression', introduction: 'Try describing the impression a place gives.',
    exercises: [emptyStation],
  },
  {
    target: '被认为是', match: /被认为是|会被认为荣誉/, title: 'A film classic',
    introduction: 'Try describing a film’s reputation.',
    exercises: [cloze('这部电影____中国电影史上的一部经典之作。', 'is considered', 'This film is considered a classic of Chinese cinema.',
      '被认为是', '是 links 被认为 to the noun phrase that tells us what the film is considered to be.', ['被認為是', '被视为', '被視為'])],
  },
  {
    target: '有所', match: /有所/, title: 'A change in prices',
    introduction: 'Try describing the extent of a change.',
    exercises: [cloze('这个月的菜价____下降。', 'somewhat', 'Vegetable prices have fallen somewhat this month.',
      '有所', '有所 qualifies 下降 without saying exactly how much prices fell.', ['略有', '稍有'])],
  },
  {
    target: '烛芯剪', match: /烛芯剪/, title: 'Candle care',
    introduction: 'Recall the name of a tool for candles.',
    exercises: [recall('Wick trimmer.', '烛芯剪', 'A pair of 烛芯剪 trims the wick of a candle.', ['燭芯剪'])],
  },
  {
    target: '把…看得太绝对', match: /看得太绝对/, title: 'Taking too rigid a view', introduction: 'Try giving your take on when children should use phones.',
    exercises: [phoneUse],
  },
  {
    match: only,
    title: 'Saying what “only” applies to',
    introduction: 'Where you put 只 helps a listener hear what you are ruling out.',
    exercises: [
      choice(
        'A neighbor thinks you are feeding the birds. You have no food and are simply waiting for a friend: “我＿＿在这儿等人。”',
        ['只是', '才刚'],
        '只是',
        '只是在这儿等人 presents waiting as the whole activity.',
      ),
      open('question',
        '朋友：“你一般什么时候去公园看鸟？为什么挑那个时候？”',
        '我一般星期天早上去，那时候人少。',
        'Giving a time and a reason helps your friend picture the visit.',
      ),
      open('express',
        'A friend asks to see your bird photo. Tell them you caught a glimpse of the bird but missed the shot.',
        '没拍，我只是看了一眼。',
        'A brief look is all you did. 只是 is one way to make that contrast explicit.',
      ),
      choice(
        'Someone asks how many feeders you hung. One was enough: “阳台太小，我＿＿挂了一个。”',
        ['只', '又'],
        '只',
        'In 只挂了一个, 只 limits the number of feeders to one.',
      ),
      open('express',
        'Reassure your neighbor that the bird feeder will be back up as soon as you’ve washed it.',
        '我拿下来洗一洗，等会儿就挂回去。',
        'An apt reply sets the neighbor straight about what you are doing.',
      ),
      open('question',
        '朋友：“阳台上来的鸟里，你能认出哪几种？”',
        '我只认得麻雀，别的都叫不出名字。',
        'Be honest about how much you know. 只认得麻雀 is one way to put the limit.',
      ),
      cloze('我____在等人，没在喂鸟。', 'just', 'I’m just waiting for someone. I’m not feeding the birds.', '只是', '只是 presents waiting as the whole of what you are doing.'),
    ],
  },
  {
    match: birds,
    title: 'Who feeds and who eats?',
    introduction: 'Try describing who is waiting, who brings the food, and who eats it.',
    exercises: [
      open('question',
        '朋友：“你一直盯着阳台，是在等什么鸟？它们来了会干什么？”',
        '我在等麻雀过来吃鸟食。',
        'You can name the birds you hope to see and describe what brings them to the balcony.',
      ),
      choice(
        '爷爷已经把小米撒在阳台上了。他退到屋里，等着麻雀＿＿。',
        ['过来吃', '过来喂'],
        '过来吃',
        'The millet is ready. 过来吃 says the sparrows come over to eat it.',
      ),
      open('express',
        'Your neighbor spots the bag of millet. Tell them you’re putting some out for the birds on the balcony.',
        '我想拿这些小米喂鸟。',
        'The person does the feeding in 我喂鸟. In 鸟吃小米 the birds do the eating.',
      ),
      choice(
        '窗边有一窝雏鸟。成鸟一天来好几趟，衔着虫子回来＿＿雏鸟。',
        ['等', '喂'],
        '喂',
        'The adult brings insects and feeds the chicks. The verb describes what the adult does.',
      ),
      open('revise',
        'Your little nephew reaches for the birds’ seeds. Make “别吃！那是鸟食！” sound gentler.',
        '这些是给小鸟留的，我去给你拿点别的，好吗？',
        'Explaining who the seeds are for or offering a different snack can soften the refusal.',
      ),
      open('question',
        '朋友：“今天早上，雏鸟在等妈妈的时候是什么样子的？”',
        '它们都伸着脖子，嘴张得大大的。',
        'You can describe what you saw or heard while the chicks waited.',
      ),
      recall('Birdseed: the food you put out for birds.', '鸟食', '鸟食 (niǎoshí) is food for birds.'),
    ],
  },
  {
    match: distraction,
    title: 'When your attention shifts',
    introduction: 'Try describing the moment your attention moved to something else.',
    exercises: [
      { ...catalogue[3]!, accepted: [] },
      open('question',
        '朋友：“你不是说做个简单的午饭吗？怎么一个小时了还没好？”',
        '我本来想查个菜谱，结果看起餐馆点评来了。',
        'An apt reply owns up to what drew you away. 本来想…结果… is one way to tell it.',
      ),
      choice(
        '图书馆很安静，可手机每响一次，我就忍不住看一眼。通知太容易让我＿＿了。',
        ['分心', '放心'],
        '分心',
        '分心 describes how the notifications pull your attention away.',
      ),
      recall('Get distracted; have your attention pulled away from what you are doing.', '分心', '分心 (fēnxīn): attention pulled away, as in 我在家容易分心。'),
    ],
  },
  {
    match: freshAir,
    title: 'Stepping outside for air',
    introduction: 'Think about why someone would step outside partway through an evening.',
    exercises: [
      { ...catalogue[1]!, accepted: [] },
      open('express',
        'Let your dinner companions know you’re stepping outside for some air and will be right back.',
        '我出去透透气，马上回来。',
        'Say where you are going and that you will be back. 透透气 is one everyday way to give the reason.',
      ),
      choice(
        '会议室门窗紧闭。休息时大家走到院子里，想＿＿。',
        ['透透气', '打听消息'],
        '透透气',
        'The stuffy room gives them a reason to get some air.',
      ),
      recall('Step out for a breather; get some fresh air.', '透透气', '透透气 (tòutòuqì): a short break for air, as in 我出去透透气。'),
    ],
  },
  {
    match: /散场|concert|演唱会/i,
    title: 'When the audience leaves',
    introduction: '散场 describes a show coming to an end as the audience disperses.',
    exercises: [
      choice(
        '最后一首歌唱完了，观众开始往出口走。演唱会刚＿＿。',
        ['开场', '散场'],
        '散场',
        '散场 marks the end, when people start to leave.',
      ),
      open('question',
        '朋友：“散场的时候门口都是人，我们在哪儿碰头方便？”',
        '咱们在马路对面那家便利店门口碰头吧。',
        'Suggest any meeting spot the two of you could find in the crowd.',
      ),
      recall('Of a show or film: let out, as the audience disperses.', '散场', '散场 (sànchǎng): the show ends and people head out.'),
    ],
  },
  {
    match: /修复|修理|damaged data/i,
    title: 'Restoring damaged data',
    introduction: '修复 is a useful verb when something damaged can be restored.',
    exercises: [
      { ...catalogue[0]!, accepted: [] },
      open('question',
        '朋友：“这部老电影的画面怎么这么清楚？不是说胶片坏了吗？”',
        '电影资料馆修复过那段受损的影像。',
        'An apt reply explains why it looks so good. 修复 can describe restoring footage or a recording.',
      ),
      recall('Restore something damaged, such as data or old footage.', '修复', '修复 (xiūfù) restores what was damaged: 修复数据, 修复老电影.'),
    ],
  },
];

const readingQuestions = [
  {
    topic: 'Signs of life at the kiosk',
    title: '河边的报刊亭',
    quote: '窗子开着，窗台上搁着半杯茶。',
    exercise: open('question',
      '《河边的报刊亭》里写道：“窗子开着，窗台上搁着半杯茶。” 邻居问你为什么觉得有人回来过，你会怎么回答？',
      '窗户开着，茶还没喝完，可能刚才还有人在里面。',
      'Use a detail from the passage to explain why you think someone was there.'),
  },
  {
    topic: 'Borrowing an umbrella',
    title: '河边的报刊亭',
    quote: '没带伞就拿一把。',
    exercise: open('question',
      '《河边的报刊亭》里，伞桶上贴着一张纸：“没带伞就拿一把。” 你刚借了一把伞，想在纸条下面留言。你会写什么？',
      '谢谢！这把伞帮了我大忙，我明天下班路过就还。',
      'Write a short note to the person who lent you the umbrella.'),
  },
  {
    topic: 'One more song',
    title: '散场以后',
    quote: '有人轻轻哼了一句，旁边的人就接上了。',
    exercise: open('question',
      '《散场以后》里写道：“有人轻轻哼了一句，旁边的人就接上了。” 朋友催你回家，你却想留下来一起唱。你会怎么跟朋友说？',
      '先别走吧，我也想跟大家唱一会儿。',
      'Let your friend know why you want to stay a bit longer.'),
  },
];

const everydayQuestions = [
  { topic: 'Weekday breakfasts', exercise: open('question',
    '工作日早上，你一般吃什么？', '我一般吃点面包，再喝杯咖啡。',
    '一般 sets up your weekday routine, and 再 adds the second part of breakfast.') },
  { topic: 'Unwinding after work', exercise: open('question',
    '忙了一天回到家，你通常怎么放松？', '我一到家就换上舒服的衣服，听会儿音乐。',
    '一到家就 makes it clear that this is what you do as soon as you get home.') },
  { topic: 'Grocery shopping', exercise: open('question',
    '你买菜之前会列清单吗？为什么？', '会，不写下来我就容易漏买东西。',
    '漏买 means you meant to buy something but missed it while shopping.') },
  { topic: 'Remembering appointments', exercise: open('question',
    '怕忘了跟人约好的时间，你一般会怎么办？', '我会在手机日历上记下来，设个提醒。',
    '设个提醒 adds what you do to make sure you see the appointment in time.') },
  { topic: 'Keeping in touch with friends', exercise: open('question',
    '跟住得比较远的朋友，你平时怎么保持联系？', '我们平时发发消息，有空也打个电话。',
    '平时 gives the usual way you keep in touch, and 有空 adds what you do when you have time.') },
];

const scriptedQuestions = [...readingQuestions, ...everydayQuestions];

function scriptedTopic(prompt: string): string | undefined {
  const question = scriptedQuestions.find(item => item.exercise.prompt === prompt);
  if (question) return question.topic;
  const scene = series.find(item => item.exercises.some(exercise => exercise.prompt === prompt));
  if (scene?.match === birds || scene?.match === only) return 'Watching and feeding birds';
  return scene?.title;
}

function demoTopicDescription(input: TurnContext): string {
  const selected = input.source.trim();
  return scriptedTopic(selected) ?? 'Prompts like “' + selected.slice(0, 100) + '”';
}

function reflect(input: TurnContext): TutorResult {
  const turns = (input.reflectionTurns ?? []).filter((turn) => turn.role === 'user' && turn.text.trim());
  const all = turns.map((turn) => turn.text).join('\n');
  const takeaways: NonNullable<TutorResult['reflection']>['takeaways'] = [];
  const add = (pattern: RegExp, text: string) => {
    for (const turn of turns) {
      const quote = turn.text.match(pattern)?.[0];
      if (!quote) continue;
      takeaways.push({ messageId: turn.id, quote, text });
      return;
    }
  };
  add(
    /等着?鸟来喂/,
    'In 等着鸟来喂, the bird sounds like the one doing the feeding. If you mean it comes to eat the seeds, try 等着鸟来吃鸟食.',
  );
  add(
    /只是在等|只在等|\bonly\b/i,
    '我只是在等 says waiting is all you are doing. Compare 我只在早上等, where 只 limits the time to mornings.',
  );
  add(
    /get distracted|分心|干别的去了|做着做着/i,
    '我容易分心 names the pull on your attention. 做着做着就干别的去了 lets the listener picture one activity turning into another.',
  );
  add(
    /透透气|fresh air/i,
    '出去透透气 gives a reason for stepping out. Add when you came back if you want to make it clear this was a short break.',
  );
  if (birds.test(all) && !takeaways.some((item) => item.text.includes('鸟来喂'))) {
    add(
      /麻雀|(?:小|喂|看)?鸟|sparrows?|birds?/i,
      'You can make the scene more specific by naming the bird’s action: 麻雀停在栏杆上 describes it landing or perching on the railing.',
    );
  }
  if (!takeaways.length) {
    add(
      /图书馆|library/i,
      '在图书馆 gives a location; 去图书馆 describes the trip. Choose the one that puts the listener at the right point in your story.',
    );
    add(
      /散场|演唱会|concert/i,
      '散场以后 locates a memory just after the show finishes and people start heading out.',
    );
  }
  const topics = [
    birds.test(all) && 'watching birds',
    only.test(all) && 'how to express “only”',
    distraction.test(all) && 'what draws your attention away',
    library.test(all) && 'time at the library',
    freshAir.test(all) && 'stepping outside for air',
    concert.test(all) && 'the concert',
  ].filter((topic) => topic !== false);
  const overview = topics.length
    ? 'You talked about ' + new Intl.ListFormat('en').format(topics) + '.'
    : turns.length
      ? 'You spoke about “' + turns[0]!.text.slice(0, 90) + '”.'
      : 'There are no learner messages to reflect on yet.';
  return { reply: overview, action: null, reflection: { overview, takeaways: takeaways.slice(0, 4) } };
}

function recentEvidence(input: TurnContext): string[] {
  return [
    ...input.tutorHistory
      .slice(-2)
      .reverse()
      .map((turn) => turn.text),
    ...input.chatHistory
      .filter((turn) => turn.role === 'user')
      .slice(-3)
      .reverse()
      .map((turn) => turn.text),
    ...input.saved
      .filter((item) => item.kind === 'Word')
      .slice(-3)
      .reverse()
      .map((item) => item.title),
  ];
}

function scriptedPractice(item: Series, exercise: Exercise): TutorResult {
  return response(item.introduction, {
    kind: 'practice',
    title: item.title,
    detail: item.introduction,
    exercise: { ...exercise, choices: [...exercise.choices], accepted: [...exercise.accepted] },
  });
}

const previousExercise = z.object({ action: z.object({ exercise: exerciseSchema }) });

function practice(input: TurnContext): TutorResult {
  // Try another scripted cue without treating the draft as a served card.
  const rejected = input.preparationRetry && previousExercise.safeParse(input.preparationRetry.rejectedDraft).data;
  const avoid = new Set([...(input.previousPrompts ?? []), ...(rejected ? cueParts(rejected.action.exercise) : [])]);
  const allowed = (kind: Exercise['kind']) => (kind !== 'open' || openWritingEnabled) &&
    (!input.exerciseForms || input.exerciseForms.includes(kind));
  // Use the same scripted cues for scheduled targets and direct requests.
  if (input.practiceWord && input.exerciseForms?.includes('recall') && input.practiceWord.meaning) {
    const w = input.practiceWord;
    const scripted = series.find(item => item.target === w.title);
    if (scripted) {
      const exercise = scripted.exercises.find(e => e.kind === 'recall' &&
        !cueParts(e).some(part => avoid.has(part)) && !repeatsRecall(w.title, e, input.taughtWith ?? []));
      return exercise ? scriptedPractice(scripted, exercise) : response('');
    }
    const cue = w.meaning.replace(/\.$/, '') + '.';
    // A settling word comes back on later days, so its cue varies.
    const prompt = [cue, 'From memory: ' + cue, 'Once more: ' + cue].find((p) => !avoid.has(p));
    if (!prompt || cue.includes(w.title)) return response('');
    // A word being taught gets a short introduction, the fallback when teaching beats fail.
    const introduction = /^Teach /.test(input.message) ? w.title + (w.pinyin ? ' (' + w.pinyin + ')' : '') + ' · ' + w.meaning : '';
    return response(introduction, {
      kind: 'practice',
      title: 'Recall',
      detail: w.meaning,
      exercise: { kind: 'recall', prompt, choices: [], accepted: [], answer: w.title, explanation: w.title + (w.pinyin ? ' (' + w.pinyin + ')' : '') + ': ' + w.meaning },
    });
  }
  if (input.practiceWord?.example && allowed('open') && !input.openWriting) {
    const w = input.practiceWord;
    const prompt = 'How would you say this in Mandarin? “' + w.translation + '”';
    if (avoid.has(prompt)) return response('');
    return response(w.title + ' (' + w.pinyin + ') · ' + w.meaning, {
      kind: 'practice',
      title: w.title,
      detail: w.meaning,
      exercise: {
        kind: 'open',
        format: 'express',
        prompt,
        choices: [],
        accepted: [],
        answer: w.example,
        explanation: 'One natural phrasing is ' + w.example + ' ' + w.meaning,
      },
    });
  }
  const writing = allowed('open') ? input.openWriting : undefined;
  const seen = new Set([...avoid, ...(writing?.recentPrompts ?? [])]);
  const recentTopics = new Set(writing?.recentPrompts.map(scriptedTopic));
  const fits = (exercise: Exercise) => allowed(exercise.kind) && !cueParts(exercise).some(part => seen.has(part)) &&
    (!input.requestedOpenFormat || (exercise.kind === 'open' && exercise.format === input.requestedOpenFormat));
  const freshTopic = (topic: string) => !recentTopics.has(topic) &&
    !writing?.preferences.some(preference => preference.description.toLowerCase().includes(topic.toLowerCase()));
  const everyday = () => {
    const question = everydayQuestions.find(item => fits(item.exercise) && freshTopic(item.topic));
    if (!question) return response('');
    return {
      ...response('', { kind: 'practice', title: question.topic, detail: 'An everyday conversation.', exercise: question.exercise }),
      everydayQuestion: true,
    };
  };
  if (writing?.material === 'none') return everyday();
  if (writing?.readingRole === 'passage') {
    if (writing.material === 'revisited') return everyday();
    const source = input.source.replace(/^Asked the tutor · [\s\S]*? · about: |^Encountered in reading: /, '')
      .split('\nSelected text: ')[0]!;
    const grounded = readingQuestions.filter(({ title, quote }) =>
      (source.startsWith(title + '\n') || source.startsWith(title + ' · ')) && source.includes(quote));
    const question = grounded.find(item => fits(item.exercise) && freshTopic(item.topic));
    if (question)
      return response('', { kind: 'practice', title: question.topic, detail: 'Respond to a detail from the reading.', exercise: question.exercise });
    return grounded.length ? everyday() : response('');
  }
  const evidence = [...(input.learnerRequests ?? []).flatMap(r => [r.message, r.title]),
    input.practiceWord?.title ?? input.source, input.difficulty ?? ''];
  let hasScriptedWriting = false;
  for (const sample of evidence) {
    const candidates = series.filter((item) => item.match.test(sample));
    for (const item of candidates) {
      const offersWriting = writing && item.exercises.some(candidate => candidate.kind === 'open');
      if (offersWriting) hasScriptedWriting = true;
      const exercise = item.exercises.find(candidate => fits(candidate) && (!offersWriting ||
        (candidate.kind === 'open' && writing.material !== 'revisited' && freshTopic(scriptedTopic(candidate.prompt) ?? item.title))));
      if (!exercise) continue;
      return scriptedPractice(item, exercise);
    }
  }
  if (writing && (writing.material === 'revisited' || hasScriptedWriting)) return everyday();
  return response('');
}

function stash(input: TurnContext): TutorResult {
  const explicitWord = input.message.match(
    /(?:stash|save|keep|remember|add|收藏|记住)\s*(?:the (?:word|phrase)\s*)?[“"「']?\s*([\p{Script=Han}]{1,8})/iu,
  )?.[1];
  const targets = ['透透气', '散场', '容易分心', '分心', '内耗', '修复', '只是', '鸟食', '喂鸟'];
  const known = [
    input.message,
    ...input.tutorHistory
      .slice(-2)
      .reverse()
      .map((turn) => turn.text),
    input.source,
  ]
    .map((text) => targets.find((word) => text.includes(word)))
    .find(Boolean);
  const title = explicitWord ?? known;
  if (!title) return response('Which Chinese word or expression would you like to keep?');

  return response('I’ve saved ' + title + ' in your journal.', {
    kind: 'stash',
    title,
    detail: demoStashGlosses[title] ?? input.message,
  });
}

// Offline teaching for the fixture's saved words, paced as the live prompt asks:
// every lesson opens with a scene; a simple word gets a sentence, a social word more room.
const zh = (text: string, pinyin: string): BeatPart => ({ kind: 'chinese', text, pinyin });
const en = (text: string): BeatPart => ({ kind: 'translation', text });
const say = (text: string): BeatPart => ({ kind: 'text', text });
const note = (text: string): BeatPart => ({ kind: 'note', text });
const demoBeats: Record<string, BeatPart[][]> = {
  散场: [
    [say('The opera has ended. The audience heads for the exits while the crew begins putting the stage away.')],
    [zh('散场以后，我帮师傅把氍毹卷好，收进后台的樟木箱里。', 'Sànchǎng yǐhòu, wǒ bāng shīfu bǎ qúshū juǎn hǎo, shōu jìn hòutái de zhāngmùxiāng lǐ.')],
    [en('After the show let out, I helped the stagehand roll up the carpet and put it in the camphorwood chest backstage.')],
    [note('散场 works for movies, concerts and meetings too. 散场以后 gives you a natural way to say what happened once everyone started leaving.')],
  ],
  透透气: [
    [say('The library has been warm and quiet for an hour, and your head feels stuffy.')],
    [zh('屋里太闷了，我出去透透气。', 'Wūli tài mèn le, wǒ chūqu tòutou qì.')],
    [en('It is stuffy inside. I’m stepping out for some air.')],
    [note('透气 is letting air through. Doubled as 透透气, it becomes a short, easy break: a few minutes outside, or a change of scene.')],
    [say('It works for the mind as well as the lungs. After a tense meeting, 出去走走，透透气 says you need to get away from it for a bit.')],
  ],
  报备: [
    [say('Your building’s management wants to know about weekend visitors before they arrive.')],
    [zh('周末有访客，需要提前向物业报备。', 'Zhōumò yǒu fǎngkè, xūyào tíqián xiàng wùyè bàobèi.')],
    [en('If you have visitors this weekend, you need to notify the property manager in advance.')],
    [note('报备 is telling someone who has a right to know, so that it is on record: 向物业报备, 向公司报备.')],
    [say('Between partners it moves into private life. A friend says that before going out she has to 跟男朋友报备.')],
    [say('Picture how that sounds. A considerate heads-up, or asking permission?')],
    [say('It can be either. Said lightly, it is a courtesy; said with a sigh, it suggests someone keeping close track.')],
  ],
  分心: [
    [say('You sit down to work, and your phone lights up on the desk.')],
    [zh('手机一响，我就容易分心。', 'Shǒujī yì xiǎng, wǒ jiù róngyì fēnxīn.')],
    [en('I get distracted easily when my phone rings.')],
    [note('分心 is having your attention pulled away from what you are doing: 分 divides, 心 is the mind. 容易分心 is the everyday way to say you are easily distracted.')],
  ],
  鸟食: [
    [say('Sparrows keep landing on your balcony railing, so you put out a small dish.')],
    [zh('我在阳台上放了一些鸟食。', 'Wǒ zài yángtái shang fàngle yìxiē niǎoshí.')],
    [en('I put some bird food out on the balcony.')],
  ],
};
export function demoTeaching(target: TeachTarget): Beat[] {
  const curated = demoBeats[target.form];
  const example = target.savedExample;
  const parts: BeatPart[][] = curated ?? [
    [say(target.encounter ? 'Back to where you met it: ' + target.encounter.split('\n')[0] : 'Here is a moment where you might hear it.')],
    ...(example ? [[{ kind: 'chinese' as const, text: example.text }], [en(example.translation)]] : []),
    [note(target.form + (target.pinyin ? ' (' + target.pinyin + ')' : '') + (target.gloss ? ': ' + target.gloss : ''))],
  ];
  return parts.map((beat, i) => ({ id: 'b' + (i + 1), parts: beat }));
}

// The legacy catalogue also has choice cards whose answer is a gloss or caption.
const demoHooks: { answers: string[]; reply: string }[] = [
  { answers: ['偕'], reply: 'Picture two white-haired people walking hand in hand down the street. The clasped hands are the 偕 in 白头偕老.' },
  { answers: ['修复'], reply: 'Picture a restorer working on an old film, frame by frame. The moment a scratch disappears and a smile becomes whole again is 修复.' },
  { answers: ['透透气', 'Step out for some air.'], reply: 'Picture pushing open a stuffy concert hall’s side door. That first cool breath outside is 透透气.' },
  { answers: ['散场', '观众往出口走，还有人哼着最后一首歌。'], reply: 'The house lights come up and a crowd pours through the exit, still humming the last song. That’s 散场.' },
  { answers: ['就算'], reply: 'Imagine a friend drawing a rain cloud over tomorrow on your calendar. Draw a hiking boot underneath and say, “就算下雨，我也去。”' },
  { answers: ['分心', '容易分心', '本来在看书，手机一响，我就去刷消息了。'], reply: 'A phone lights up beside an open book, pulling one eye to the screen. That split is the 分 in 分心.' },
  { answers: ['鸟食'], reply: 'Hear the seeds rattle into a metal dish, then the tap of a sparrow’s beak. That little meal is 鸟食.' },
  { answers: ['过来吃'], reply: 'Watch the sparrow hop over (过来) and dip its beak into the millet (吃).' },
  { answers: [phoneUse.answer], reply: 'Picture a parent changing their mind as soon as they hear the child’s age. The issue goes after 把, and 看得太绝对 describes the rigid take they just reconsidered.' },
  { answers: ['喂', '喂鸟'], reply: 'Picture a robin dropping a worm into a wide-open beak. 喂 is what the robin carrying the worm does.' },
  { answers: ['只是'], reply: 'Picture empty palms as someone explains, “我只是在等人。” Waiting is the whole story.' },
  { answers: ['只'], reply: 'One lonely feeder hangs from the balcony. Hold up a single finger as you say “我只挂了一个。”' },
  { answers: ['报备'], reply: 'Picture the guard penciling your visitor’s name into a logbook. That little pencil mark is what your heads-up, 报备, leaves behind.' },
  { answers: ['内耗'], reply: 'Picture two teammates pulling opposite ends of a rope. All their effort goes into fighting each other (内耗) while the load stays put.' },
  { answers: ['蜘蛛'], reply: 'Catch a glint of silk across the windowsill, then trace the thread back to its eight-legged spinner, the 蜘蛛.' },
  { answers: ['值得'], reply: 'Picture a much-read book falling open at a dog-eared page. As you settle in for a second read, you think, “值得再读一遍。”' },
  { answers: ['有所'], reply: 'Imagine a thermometer dropping just one notch. That small, welcome change is the 有所 in 情况有所好转.' },
  { answers: ['图书馆'], reply: 'Hear the soft thud of a date stamp inside the book you’re borrowing. You’re at the 图书馆.' },
];

function demoReveal(card: RevealCard): string {
  if (card.expected === '行') {
    if (/行业|line of work|trade/i.test(card.explanation))
      return 'Picture a baker rolling up floury sleeves and saying “我在这行干了十年。” 这行 (zhè háng) is the trade those hands know.';
    if (/可以|acceptable|workable/i.test(card.explanation))
      return 'Picture someone moving a lunch date to Friday and asking “周五行吗？” The nod says 行 (xíng).';
  }
  const hook = demoHooks.find(h => h.answers.includes(card.expected));
  if (!hook) throw new Error('No offline memory hook for this exercise');
  return hook.reply;
}

const writtenInChinese = /\p{Script=Han}/u;

export function demoTutor(input: TurnContext): TutorResult {
  const result = demoTurn(input);
  // Offline, an open answer lands when it is written in Chinese.
  return input.trigger === 'answer' ? { ...result, landed: writtenInChinese.test(input.message) } : result;
}

function demoTurn(input: TurnContext): TutorResult {
  const text = input.message.trim();
  const described = text + '\n' + input.source;
  switch (input.trigger) {
    case 'externalTriage':
      return { externalTriage: demoExternalTriage(input) };
    case 'capture':
      return { capture: demoCapture(input) };
    case 'chatNotice':
      return { points: demoChatNotice(input) };
    case 'notice':
      return { notice: demoNotice(input) };
    case 'wordVariant': {
      if (!input.wordVariant) throw new Error('Missing word retry target');
      return { wordVariant: demoWordVariant(input.wordVariant) };
    }
    case 'contrastLesson':
      if (!input.contrastLesson) throw new Error('Missing contrast lesson');
      return { contrastLesson: demoContrastLesson(input.contrastLesson) };
    case 'correctionLesson':
      if (!input.correctionLesson) throw new Error('Missing correction lesson target');
      return { correctionLesson: demoCorrectionLesson(input.correctionLesson) };
    case 'refresh': {
      if (!input.refresh) throw new Error('Missing refresh target');
      const refresh = demoRefresh(input.refresh);
      if (!refresh) throw new Error('No fresh offline pair for this expression');
      return { refresh };
    }
    case 'teach':
      if (!input.teach) throw new Error('Missing teaching target');
      return { beats: demoTeaching(input.teach) };
    case 'admit':
      // Offline: admit the curated words the demo can teach, except one too basic to need teaching.
      return { admission: { decisions: demoAdmission(input, (form) => isDemoWord(form) && form !== '图书馆') } };
    case 'wordIntake':
      if (!input.wordIntake) throw new Error('Missing word intake');
      return { wordDecision: demoIntake(input.wordIntake) };
    case 'reflect':
      return reflect(input);
    case 'practice':
      return practice(input);
    case 'topicPreference':
      return { topicDescription: demoTopicDescription(input) };
    case 'answer': {
      if (text === '我可不可以先用英文说吗？')
        return {
          ...response(questionPoint + '\n' + text + ' → 我可不可以先用英文说？'),
          callback: input.callbackAvailable ? {
            kind: 'revision', sentence: tomorrowRequest, instruction: 'Make the request sound natural.',
            point: questionPoint, issueParts: ['可不可以', '吗'], fixes: ['我可不可以明天再交？', '我可以明天再交吗？'],
          } : null,
        };
      if (only.test(input.source) && text.includes('只在等'))
        return {
          ...response(
            'If you mean “just waiting,” 只在等 can leave the scope of 只 unclear, while 只是 explicitly limits the whole activity.\n' +
            text + ' → ' + text.replace('只在等', '只是在等'),
          ),
          observation:
            'With 只在等, consider what “only” limits: 只在这儿等 singles out a place, while 只是在等 frames waiting as all you are doing.',
        };
      if (birds.test(input.source) && /鸟来喂/.test(text))
        return {
          ...response('喂 makes the bird the one doing the feeding, so use 吃 for what it comes to do.\n' +
            text + ' → ' + text.replace('鸟来喂', '鸟来吃') +
            '\nYou could also say 鸟过来吃鸟食 to name what the bird comes over to eat.'),
          callback: input.callbackAvailable ? {
            form: '过来吃', reason: 'The learner wanted the birds to come and eat. The same invitation works at the dinner table.',
            recall: {
              prompt: '饭好了，快____吧！', hint: 'come over and eat', translation: 'Dinner’s ready. Come over and eat!',
              accepted: ['過來吃'], explanation: '过来吃 brings the person doing the eating over to where the food is.',
            },
          } : null,
        };
      const eating = text.match(/(?:鸟|麻雀|它们)[^。！？]{0,15}?(?:吃|啄)/);
      if (birds.test(input.source) && eating)
        return response('With “' + eating[0] + '”, the listener can tell who is doing the eating.');
      if (text.includes('本来') && text.includes('结果'))
        return response(
          '本来 sets up your original intention and 结果 introduces what actually happened. That sequence makes the change easy to follow.',
        );
      if (only.test(input.source) && /只[在是认]/.test(text))
        return response('The words after 只 tell the listener what “only” applies to.');
      const exercise = [
        ...series.flatMap(item => item.exercises),
        ...scriptedQuestions.map(item => item.exercise),
      ].find(item => input.source.includes(item.prompt));
      if (exercise && exercise.answer === text) return response(exercise.explanation);
      if (writtenInChinese.test(text)) return response('Thanks for your answer.');
      if (exercise) return response('One possible phrasing is “' + exercise.answer + '” ' + exercise.explanation);
      return response('Which part of your wording would you like to revisit?');
    }
    case 'reveal':
      if (!input.reveal) throw new Error('A reveal needs its practice card');
      return { reply: demoReveal(input.reveal) };
    case 'miss': {
      const { kind, prompt, hint, expected }: Cue & { kind: string; expected: string } = JSON.parse(input.source);
      if (kind === 'revision' && prompt === tomorrowRequest) {
        if (/^(?:我可不可以明天再交|我(?:可以|能)明天再交吗|我明天再交(?:可以吗|行不行))[？?]?$/.test(text)) {
          const reason = 'That naturally asks permission to hand it in tomorrow using one question form.';
          return { reply: reason, valid_alternative: { answer: input.message, reason } };
        }
        return response(questionPoint + ' Ask whether handing it in tomorrow is OK.');
      }
      if (kind === 'recall' && prompt === phoneUse.prompt && expected === phoneUse.answer) {
        if (text === '把事情看得太绝对') {
          const reason = '把事情看得太绝对 fits the blank and uses 事情 as the object of 把…看得太绝对.';
          return { reply: reason, valid_alternative: { answer: input.message, reason } };
        }
        if (text === '一概而论' && !hint?.includes('把…看得太绝对')) {
          const reason = '一概而论 fits because the advice depends on the child’s age.';
          return { reply: reason, valid_alternative: { answer: input.message, reason } };
        }
        return response('Put the issue after 把 and finish with 看得太绝对 to express taking too rigid a view.');
      }
      if (kind === 'recall' && (
        (prompt.includes(unrelatedReports.prompt) && expected === unrelatedReports.answer && text === '毫无关系') ||
        (prompt.includes(unrelatedPowerCut.prompt) && expected === unrelatedPowerCut.answer && text === '毫不相关')
      )) {
        const reason = text === '毫无关系'
          ? '两份报告毫无关系 naturally says that the two reports have no connection at all.'
          : '跟停电毫不相关 also rules out any connection with the power cut.';
        return { reply: reason, valid_alternative: { answer: input.message, reason } };
      }
      if (kind === 'recall' && prompt.includes(emptyStation.prompt) && expected === emptyStation.answer && text === '让我感觉') {
        if (hint === 'makes people feel')
          return response('让我感觉 gives your own reaction. Use 让人觉得 for the effect on people in general.');
        return {
          reply: '让我感觉 gives your own reaction as you enter the station. 让人觉得 describes the impression it gives people in general.',
          ambiguous_cue: {
            answer: input.message,
            learnerReading: 'The learner steps into the scene and describes how the station makes them feel.',
            intendedReading: 'The card describes the effect of the empty station on anyone who enters.',
            reason: '“Makes you feel” can invite a personal reaction or describe a general impression.',
          },
          ...(input.retryTarget === expected && input.callbackAvailable && {
            retry: { choice: 'contrast', reason: 'The station cue allows a personal reaction. Practise reporting a general impression someone else had.' },
            callback: {
              form: expected, reason: 'Give the impression visitors describe without making the speaker one of those visitors.',
              recall: {
                prompt: '听去过的人说，那个小院____很亲切。', hint: 'makes visitors feel', translation: 'People who’ve been there say the little courtyard makes you feel right at home.',
                accepted: ['讓人覺得'], explanation: '让人觉得 gives the impression the courtyard makes on visitors in general.',
              },
            },
          }),
        };
      }
      const catalogueId = catalogue.find(card => card.answer === expected)?.id;
      if (expected === '修复')
        return response(text === '修理'
          ? '修理 works for fixing a device, as in 修理电脑. 修复 emphasizes restoring something to its original condition.'
          : '复 carries the idea of returning something to working order.');
      if (expected === '只是' && text === '才刚')
        return response('才刚 puts the emphasis on how recently you started.');
      if (expected === '只' && text === '又')
        return response('又 would suggest doing it again or adding another.');
      if (expected === '过来吃' && text === '过来喂')
        return response('In 过来喂, the one coming over does the feeding. In 过来吃, the one coming over eats.');
      if (expected === '透透气' || catalogueId === 'step-out')
        return response('The doubled 透 in 透透气 suggests a short break for air.');
      if (expected === '就算' && text === '尽管')
        return response('尽管 treats the circumstance as given. 就算 leaves it open whether it will happen.');
      if (expected === '散场' || catalogueId === 'san-chang')
        return response('Picture the audience leaving. 散 is the crowd dispersing.');
      if (expected === '分心' && text === '放心')
        return response('放心 means you feel reassured. 分心 describes your attention being pulled away.');
      if (expected === '分心' || catalogueId === 'fen-xin')
        return response('Think of 分心 as your attention splitting between two things.');
      if (kind === 'recall') return response('Try recalling “' + expected + '” from this cue.');
      return response('');
    }
    case 'photoExplore': {
      // The offline tutor always sees the same synthetic budget label.
      const { title: form, ...entry } = screenshotWord;
      const imageEvidence = demoBudgetSign;
      if (text.includes('over budget')) return { imageEvidence, reply: '超过预算 means “go over budget”, as in 这个月我们超过预算了。' };
      const reply = /pinyin|pronounc|read/i.test(text) ? '预算 is pronounced yùsuàn.'
        : input.focus ? 'In the offline example, 预算 is the budget, the amount set aside for spending.'
        : 'In the offline example, the heading 本月预算 means “this month’s budget.”';
      return { reply, imageEvidence, word: { form, ...entry }, suggestion: 'How do I say “over budget”?' };
    }
    case 'guidedAsk': {
      if (!input.captureTask) throw new Error('Missing guided question');
      const { intent, response: reading, question } = input.captureTask;
      if (input.image && intent === 'sense')
        return { reply: 'In the offline example, 本月预算 labels a budget for this month. The label alone doesn’t say how much has been spent.' };
      if (input.image && intent === 'read')
        return { reply: 'In the offline example, I read 本月预算 · běn yuè yùsuàn · this month’s budget.' };
      if (text.includes('你可真行')) {
        if (question?.includes('可')) return { reply: '可 adds emphasis here, like “really” in “You really are something.”' };
        if (intent === 'tone' && !reading) return { reply: 'That could be praise or a dig. What happened just before they said it?' };
        return { reply: '你可真行 means “You really are something.” Tone and what just happened can turn praise into sarcasm.' };
      }
      if (text.includes('我昨天有去超市')) {
        if (intent === 'understanding') return { reply: 'Compare your reading with “I did go to the supermarket yesterday.”' };
        return { reply: 'For a simple report, try 我昨天去了超市。In some varieties of Mandarin, 有去 can emphasize “I did go.”' };
      }
      if (input.image) return { reply: 'In the offline example, 本月预算 (běn yuè yùsuàn) means “this month’s budget.”' };
      return { reply: 'In this offline example, I can check 我昨天有去超市 or explain the tone of 你可真行.' };
    }
    case 'ask':
      if (input.image) return response('In the offline example, 本月预算 (běn yuè yùsuàn) means “this month’s budget.” 本月 means “this month,” and 预算 is the amount planned for spending.');
      break;
  }
  const asksStatus =
    /(?:already|pending|queued|queue(?:d)? yet|upcoming|in (?:my|the) (?:queue|session)|on (?:my|the) list|what.*(?:scheduled|ready)|排好|排队了吗|有哪些练习)/i.test(
      text,
    ) || /^(?:did|have|is|are|do I have|what(?:’s|'s| is))\b.*(?:practi[cs]e|exercises?|queue)/i.test(text);
  const command = text.replace(/^(?:(?:can|could|would) (?:you|we|I)\s+)?(?:please\s+)?/i, '');
  const queueRequest =
    /^give me something on\b/i.test(command) || /^(?:queue|practi[cs]e|rehearse)\b|^(?:add|make|create|give|schedule|put|let[’']?s|I (?:want|would like)|I'd like)\b.*(?:practi[cs]e|exercise|drill|queue)|^(?:安排|想做|来个).*练习/i.test(
      command,
    );
  if (asksStatus && input.lookupPractice) {
    const status = input.lookupPractice();
    const named = text.match(/[\p{Script=Han}]+/gu) ?? [];
    const matches = (entry: { title: string; prompt?: string; detail?: string }) =>
      !named.length || named.some(form => [entry.title, entry.prompt, entry.detail].some(value => value?.includes(form)));
    const lines = [
      ['Waiting for later', status.pending.filter(matches)] as const,
      ['In your current session', status.active.filter(matches)] as const,
      ['Requested for later, still to prepare', status.requests.filter(matches)] as const,
    ].flatMap(([label, items]) => items.length ? [label + ' · ' + items.map(item => item.title).join(', ') + '.'] : []);
    return response(lines.join(' ') || 'I don’t see a matching exercise or practice request.');
  }
  if (!openWritingEnabled) {
    const wantsExercise = queueRequest || /^(?:give me|ask me|I (?:want|would like)|let me|do |try |have |请|我想|给我)/i.test(command);
    const freeWriting = /free[ -]?writ(?:e|ing)|open(?:[ -]ended)? (?:writing|questions?|prompts?)|writing prompts?|everyday questions?|in my own words|自由写作|开放式写作|造句/i;
    const composition = /\b(?:writ(?:e|ing)|make up|invent) (?:freely|about|(?:a |my own )?(?:sentences?\b(?! pattern)|paragraph|response|story))/i;
    if (wantsExercise && (freeWriting.test(command) || composition.test(command)))
      return response('Practice doesn’t offer free writing at the moment. Would you like to fill in a missing phrase in a sentence instead?');
    if (queueRequest && /practi[cs]e (?:for |on )?(?:this|the) (?:passage|reading)[.?!]?$/i.test(command))
      return response('Which expression or pattern in the passage would you like to practise?');
  }
  if (queueRequest) {
    const forms: string[] = text.match(/[\p{Script=Han}]+/gu) ?? [];
    const subject = [text, input.source, ...(!forms.length ? recentEvidence(input) : [])]
      .map(part => series.find(item => item.match.test(part))).find(Boolean);
    if (!forms.length && subject?.target) forms.push(subject.target);
    const title = forms.join(' / ') || subject?.title || text;
    return response('I’ve noted your request for ' + title + '. I’ll work it into a later practice session.',
      { kind: 'practice', title, detail: subject?.introduction ?? text, forms });
  }
  if (input.captureFollowUp && requestsCaptureNote(text)) {
    return response('I’ve kept the passage as a note.', {
      kind: 'note', title: input.captureFollowUp.text, detail: input.captureFollowUp.text,
    });
  }
  const note = text.match(
    /^(?:(?:could|can) you\s+)?(?:please\s+)?(?:(?:save|keep|add|make) (?:a |this )?note(?: that)?|note to self|记一笔)\s*[:：,]?\s+(.+)$/is,
  );
  if (note)
    return response('I’ve kept your note.', {
      kind: 'note',
      title: note[1]!.trim(),
      detail: input.source.trim() || note[1]!.trim(),
    });
  if (
    /^(?:(?:could|can) you\s+)?(?:please\s+)?(?:stash|save|keep|remember|add)\b/i.test(text) ||
    /^(?:收藏|记住)/.test(text)
  )
    return stash(input);
  if (/值得/.test(described) && /意思|什么意思|mean|explain|worth/i.test(text))
    return response('值得 (zhíde) means “to be worth.” In 这本书值得看吗, 值得看 means “worth reading,” so the question is “Is this book worth reading?”');
  if (input.captureFollowUp?.text.includes('一部电影') && /部/.test(text) && /measure word|classifier|量词/i.test(text))
    return response('Yes. 部 is a measure word for films and other works. 一部电影 means “a movie,” so 我昨天看了一部电影 sounds natural.');
  const focus =
    [text, input.source].find((part) => series.some((item) => item.match.test(part)) || /内耗/.test(part)) ??
    text;
  if (only.test(focus))
    return response(
      '只 goes before the part you want to limit. 我只在早上等 means mornings are the only time I wait. 我只是在等 means waiting is all I’m doing.',
    );
  if (birds.test(focus))
    return response(
      'If the birds are coming to eat what you put out, try 我在等鸟过来吃鸟食. In 我想喂鸟, you are the one feeding them.',
    );
  if (freshAir.test(focus))
    return response(
      '透透气 (tòu tou qì) means to get some air. 我想出去透透气 works even when what you really want is a change of scene.',
    );
  if (distraction.test(focus))
    return response(
      'If you mean that staying on task is hard, 我在家容易分心 fits. If you want to describe what actually happens, try 我做着做着就干别的去了. Which is closer to your thought?',
    );
  if (/内耗/.test(focus))
    return response(
      '内耗 also works for a group. 两个部门争来争去，公司的内耗越来越严重。 The organization loses energy to its own friction.',
    );
  if (/散场/.test(text))
    return response(
      '散场 (sànchǎng) is when a performance ends and the crowd begins to leave. 散场以后 places the story in that little stretch of time afterwards.',
    );
  if (/chat|reflect|聊天|回顾/i.test(text)) return response(reflect(input).reply ?? '');
  return response(
    'I don’t have an offline example for that expression. The live tutor can discuss it in context.',
  );
}

export function demoFriend(input: TurnContext): string {
  if (input.image) return '图片收到了！离线时我看不到里面的细节。';
  const text = input.message;
  const previous = input.chatHistory.filter((turn) => turn.role === 'assistant').map((turn) => turn.text);
  const topic =
    [
      text,
      input.topic ?? '',
      ...input.chatHistory
        .filter((turn) => turn.role === 'user')
        .slice(-2)
        .reverse()
        .map((turn) => turn.text),
    ].find((part) =>
      [birds, library, concert, distraction, freshAir].some((pattern) => pattern.test(part)),
    ) ?? '';
  let replies: string[];
  if (birds.test(topic)) {
    if (/鸟食|种子|seeds?|喂|feed/i.test(text))
      replies = [
        '把鸟食放好以后，最有意思的就是等第一只过来。它可能先在栏杆上停一会儿，看看四周才肯下嘴。',
        '要是有一只先吃上了，旁边那几只大概也会跟过来。一下子就热闹了。',
      ];
    else
      replies = [
        '麻雀落在阳台上时，常常是先听见爪子轻轻一响，回头才看见它。安静等一会儿倒挺有意思。',
        '要是离得远，看不清羽毛，还能听叫声。光听声音和亲眼看见，感觉挺不一样。',
      ];
  } else if (distraction.test(topic))
    replies = [
      '手机最会挑时候，刚想专心就亮一下。等回过神来，书还停在原来那一页。',
      '在家桌子旁边还有杯子要洗、衣服要收，每件事好像都只需要一分钟。',
    ];
  else if (library.test(topic))
    replies = [
      '图书馆那种安静挺特别的。大家明明都在忙自己的事，坐在一起又像有个伴。',
      '尤其是能听到翻书声的时候，比家里完全没动静还容易坐住。',
    ];
  else if (concert.test(topic))
    replies = [
      '演唱会结束以后，人都走到街上了，耳朵里好像还留着最后一首歌。',
      '有时候回家路上有人轻轻哼一句，旁边的人也接得上，倒像演出还没完。',
    ];
  else if (freshAir.test(topic))
    replies = [
      '哪怕只出去走一圈，街上的声音一换，心情也跟着松一点。',
      '晚上出去走走挺好，风凉一点，脚步也慢下来。',
    ];
  else if (input.topic?.trim() && input.topic !== 'Conversation')
    replies = [
      '说到' + input.topic + '，你最先想到的是哪一个画面？',
      '有时候一个小细节比从头讲起更有意思。你刚才想到的那个细节是什么？',
    ];
  else if (/^(你好|嗨|hello|hi)[！!。,.，\s]*$/i.test(text)) return '你好！今天有什么想聊的？';
  else return '你刚才说的这件事，我还想多听一点。后来呢？';
  return replies.find((reply) => !previous.includes(reply)) ?? replies[previous.length % replies.length]!;
}
