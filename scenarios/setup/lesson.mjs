// A synthetic encounter, then two different prompts on the same meaning.
export const encounter = '地铁上有人打电话，我写报告时总是分心。';
export const word = { title: '分心', pinyin: 'fēn xīn', meaning: 'get distracted',
  example: '我一听见音乐就分心。', translation: 'Music distracts me.', reuseId: null, sense: 'occurrence', alternative: null };
export const first = { prompt: '上课看手机容易____。', hint: 'get distracted',
  translation: 'Looking at your phone in class makes it easy to get distracted.' };
export const review = { prompt: '开车的时候别____。', hint: 'lose focus',
  translation: 'Stay focused while driving.' };
export const focus = 'Describe losing concentration during a task.';

export function exercise(cue) {
  return { reply: '', action: { kind: 'practice', title: 'Attention', detail: focus,
    exercise: { kind: 'recall', ...cue, choices: [], answer: word.title, accepted: [],
      explanation: '分心 means to lose focus.' } } };
}

export function lesson() {
  return {
    wordDecision: { wordDecision: { kind: 'ready', words: [word], explanation: '分心 means your attention wandered.', saveRequested: true } },
    admission: { admission: { decisions: [{ form: word.title, admit: true, reason: 'Useful for daily distractions.' }] } },
    practice_curation({ candidates }) {
      const candidate = candidates.find(c => c.label === word.title && c.practice.newLesson);
      return { additions: candidate ? [{ members: [candidate.id], focus, taughtAt: null,
        objectives: ['production'], introduction: 'lesson', rationale: 'A common problem on the train.' }] : [] };
    },
    beats: { beats: [
      { id: 'scene', parts: [{ kind: 'text', text: 'You are trying to work on the train.', pinyin: null }] },
      { id: 'line', parts: [{ kind: 'chinese', text: encounter, pinyin: null }] },
      { id: 'meaning', parts: [{ kind: 'translation', text: 'Someone was on the phone on the subway. I kept getting distracted while writing my report.', pinyin: null }] },
    ] },
    exercise: exercise(first),
    refresh: { refresh: { sentence: '看书的时候，电视声让我分心。', note: '分心 (fēn xīn) means to get distracted.',
      recall: { ...review, accepted: [], explanation: '分心 describes losing focus at the wheel.' } } },
  };
}
