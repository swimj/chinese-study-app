import { cueParts, repeatsRecall } from './src/tutor/situations/recall.ts';
import type { WordVariantExample, WordVariantRequest } from './src/tutor/situations/word-variant.ts';

// Script only senses the offline tutor can ground in the original card.
const examples: Record<string, { sense: RegExp; examples: WordVariantExample[] }> = {
  只是: {
    sense: /merely|simply|just\b|whole activity/i,
    examples: [{
      sentence: '我只是随口提了一句，没想到大家都当真了。', hint: 'merely', translation: 'I merely mentioned it in passing. Everyone took it seriously.',
      pinyin: 'zhǐshì', accepted: ['只'], explanation: '只是 limits what the speaker did to making a passing remark.',
    }, {
      sentence: '这只是草稿，明天还要改。', hint: 'only', translation: 'This is merely a draft. We still have revisions to make tomorrow.',
      pinyin: 'zhǐshì', accepted: [], explanation: '只是草稿 plays down the status of this draft.',
    }],
  },
  分心: {
    sense: /distract|attention|focus/i,
    examples: [{
      sentence: '比赛时，场边的喊声让我分心了。', hint: 'distracted me', translation: 'During the match, the shouting from the sidelines distracted me.',
      pinyin: 'fēnxīn', accepted: [], explanation: '让我分心 describes the shouts pulling the player’s attention away from the match.',
    }, {
      sentence: '我切菜时别逗我笑，一分心就容易切到手。', hint: 'lose focus', translation: 'Please save the jokes while I’m chopping. If I get distracted, I could cut myself.',
      pinyin: 'fēnxīn', accepted: [], explanation: '一分心就容易切到手 links a moment of distraction to the risk of cutting your hand.',
    }],
  },
  报备: {
    sense: /notif|inform|record|report|heads.up/i,
    examples: [{
      sentence: '临时换班要先向值班经理报备。', hint: 'report in advance', translation: 'A last-minute shift swap has to be reported to the manager on duty.',
      pinyin: 'bàobèi', accepted: ['報備'], explanation: '向值班经理报备 means to inform the manager so the change is on record.',
    }],
  },
};

export function demoWordVariant(target: WordVariantRequest): WordVariantExample {
  const entry = Object.hasOwn(examples, target.form) ? examples[target.form] : undefined;
  const known = [...cueParts(target.original), target.original.explanation, ...target.previousPrompts];
  const example = entry?.sense.test(target.gloss || target.original.explanation + ' ' + target.original.prompt)
    && entry.examples.find(e => !repeatsRecall(target.form, { ...e, prompt: e.sentence.replace(target.form, '____') }, known));
  if (!example) throw new Error('No fresh offline example for this word and sense');
  return example;
}
