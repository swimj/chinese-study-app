import type { SituationName } from '../tutor/situations/index.ts';

// Live calls and reports only. Omitted tools means none.
// Read arrays and ID-keyed maps as one item. A $ describes the scalar case
// when a field can also hold an object. Variants add to the base fields.
export type Fields = { [field: string]: string | Fields };
export type Call = {
  purpose: string;
  input: Fields;
  output: Fields;
  tools?: string[];
  binaryOutput?: Fields;
  photo?: { input: Fields; output?: Fields };
  openWriting?: { input: Fields; output: Fields };
};

const focus = { x: 'left edge', y: 'top edge', width: 'selection width', height: 'selection height' };
const photo = { input: { image: 'read screenshot', focus } };
const captureTask = { intent: 'chosen task', question: 'custom question', response: 'learner interpretation or context' };
const clarification = { text: 'original submission', question: 'resolve ambiguity', previousReply: 'prior clarification' };
const cue = { prompt: 'visible task', hint: 'meaning cue', translation: 'sentence meaning' };
const turn = { role: 'speaker', text: 'conversation continuity', source: 'ground reference' };
const reference = { kind: 'source type', quote: 'anchor discussion', label: 'source title' };
const history = {
  ...turn, kind: 'distinguish observations', sourceLabel: 'question context', reference,
  captureKind: 'submission type', captureIntent: 'chosen task', captureResolved: 'clarification status',
};

// Each recall result is a list of records from the requested collection.
export const recallResults = {
  tutor: history, chat: turn,
  annotations: { ...turn, quote: 'annotated words' },
  saved: { kind: 'type of save', title: 'saved subject', detail: 'saved content', source: 'original context',
    author: 'message author', reference, savedAt: 'when saved' },
};

const recall = { prompt: 'one situation shown once, one expression for recall', hint: 'cloze meaning', translation: 'translation disclosure',
  accepted: 'individually valid alternatives', explanation: 'answer review' };
const action = {
  kind: 'action dispatch', title: 'item or card title', detail: 'saved practice card rationale',
  exercise: { ...recall, kind: 'card renderer', format: 'writing renderer', choices: 'choice buttons', answer: 'grader and review' },
};
const contrastExample = { use: 'when it fits', sentence: 'lesson example', translation: 'example meaning' };
const preparationRetry = { step: 'unused', reason: 'repair instruction', rejectedDraft: 'raw draft to repair' };
const writer = { focus: 'teaching objective', earlierTeaching: 'build on prior explanation', preparationRetry };
const previousPrompts = 'avoid repeated tasks';
const target = { form: 'expression', pinyin: 'preserve reading', gloss: 'intended sense',
  savedExample: { text: 'prior usage', translation: 'example meaning' } };
const correction = { line: 'learner wording', flawedForm: 'locate slip', reach: 'quote gap without diagnosing an error', form: 'intended form',
  relatedForms: 'related repairs', note: 'explain difficulty' };
const lookupSource = { kind: 'encounter setting', part: 'part of card' };
const sense = { pinyin: 'reading', gloss: 'sense', sentence: 'usage context', contextStart: 'which occurrence' };
const lookups = {
  ...sense, count: 'repetition', readingCount: 'distinct readings', practiceCardCount: 'distinct cards',
  messageCount: 'distinct messages', firstAt: 'first exposure', lastAt: 'recency', documentId: 'match reading',
};
const passage = { before: 'left context', focus: 'pointed text', after: 'right context' };
const decision = { answers: { selection: {
  type: 'decision parser', noul: 'binary winner selection', choice: 'option matching', probabilities: 'winner confidence and trace',
  confidence: 'unused',
} } };

export const modelCalls = {
  friendTurn: {
    purpose: 'Continue a casual chat in Mandarin.',
    input: { source: 'discussion material', topic: 'opening subject', recentChatTurns: turn, message: 'latest remark' },
    photo: { input: { image: 'latest picture and up to one labelled earlier picture from the last 12 thread turns' } },
    output: { text: 'chat reply' },
  },
  ask: {
    purpose: 'Answer a Tutor question and handle an explicit journal request.',
    input: {
      trigger: 'turn type', surface: 'current room', message: 'request', topic: 'chat subject',
      source: {
        $: 'room or passage', exercise: { $: 'exercise prompt', ...cue }, learnerAnswer: 'attempt', correct: 'result',
        expected: 'reference answer', accepted: 'other answers', explanation: 'answer rationale', feedback: 'earlier reply',
        outcome: 'reveal status', hook: 'memory aid', overview: 'reflection summary', selected: 'question focus',
        takeaways: { quote: 'learner wording', text: 'teaching point' },
      },
      recentTutorTurns: history, recentChatTurns: turn, recentReadings: 'resolve reading references',
      captureClarification: clarification,
    },
    photo: { input: { image: 'latest picture and up to one labelled earlier picture from the last 8 Tutor turns or selected capture', focus } },
    tools: ['recall', 'lookup_practice'], output: { reply: 'Tutor conversation',
      action: { kind: 'save or request practice', title: 'item or practice subject', detail: 'saved detail or learner aim', forms: 'practice exclusions and contrast' } },
  },
  guideCapture: {
    purpose: 'Suggest next steps for a Stash submission.',
    input: { kind: 'allowed choices', text: 'phrase or photo note' }, photo,
    output: { actions: 'Tutor options', suggestion: 'question button' },
  },
  capture: {
    purpose: 'Route free input or collect photo evidence.',
    input: { message: 'submission', source: 'where encountered', clarification },
    output: { capture: { kind: 'Home routing', target: 'word intake', intent: 'save or ask', question: 'clarification turn' } },
    photo: { input: { ...photo.input, captureTask },
      output: { capture: { imageEvidence: { transcription: 'word grounding and history', description: 'screenshot context' } } } },
  },
  photoExplore: {
    purpose: 'Explore a photo and optionally offer one expression to open.',
    input: { message: 'note or follow-up', source: 'photo context', photoTurns: {
      role: 'speaker', text: 'recent exchange about this photo', focus,
    } },
    photo: { input: { image: 'photo under discussion', focus } },
    output: { reply: 'Tutor observation or answer', suggestion: 'optional follow-up question',
      imageEvidence: { transcription: 'quoted wording', description: 'visual context' },
      word: { form: 'link in reply', pinyin: 'reading', meaning: 'contextual gloss', example: 'example sentence',
        translation: 'example meaning' } },
  },
  guidedAsk: {
    purpose: 'Answer the chosen Stash question.',
    input: { captureTask, message: 'phrase or photo note', source: 'supplied context' }, photo,
    output: { reply: 'Tutor conversation' },
  },
  externalTriage: {
    purpose: 'Decide which points in an external note merit follow-up.',
    input: { forms: 'mentioned expressions', learnerQuote: 'identify learner evidence',
      learningPoint: 'interpret the question or intended meaning', tutorFeedback: 'prior explanation' },
    output: { externalTriage: { words: 'word intake', material: 'writing pool', reason: 'note review',
      corrections: { form: 'correction target', kind: 'target type', gloss: 'target meaning', evidence: 'quote check',
        flawedForm: 'slip attribution', note: 'correction lesson' } } },
  },
  wordIntake: {
    purpose: 'Prepare a word entry or ask which sense was meant.',
    input: { wordIntake: { text: 'submission', context: 'intended usage',
      history: { question: 'ambiguity', suggestions: 'options offered', reply: 'disambiguation' },
      senses: { title: 'exact form', senseId: 'link key', pinyin: 'reading', label: 'meaning', notes: 'sense limits' },
      localWords: { id: 'reuse key', title: 'match form', detail: 'match sense', senseId: 'check reuse' } } },
    output: { wordDecision: { kind: 'intake routing', question: 'clarification turn', suggestions: 'reply choices',
      explanation: 'Tutor reply and admission', saveRequested: 'admission intent',
      words: { title: 'word heading', pinyin: 'word reading', meaning: 'word detail', example: 'word example',
        translation: 'example display', reuseId: 'saved word match', sense: 'link or growth decision',
        alternative: { senseId: 'switch option', example: 'switched example', translation: 'switched translation' } } } },
  },
  admit: {
    purpose: 'Decide which expressions merit sustained practice.',
    input: { origin: 'lookup provenance', sent: 'original request', context: 'usage', replies: 'clarifications',
      explicit: 'save intent', explanation: 'sense taught', forms: {
        form: 'candidate', pinyin: 'reading', gloss: 'meaning', example: 'usage',
        encounters: { otherIntake: 'repeat interest', otherIntakeContext: 'distinguish occasions',
          selectedInMessage: { quote: 'active selection', sentence: 'conversation context', author: 'message author' },
          selectedInReading: 'active selection', selectedInPractice: { quote: 'active selection', cardSentence: 'practice context' },
          learnerChat: 'independent use', productionNeed: 'observed reach',
          lookups: { ...lookups, form: 'queried form', source: lookupSource } },
      } },
    output: { admission: { decisions: { form: 'candidate match', admit: 'practice eligibility', reason: 'admission record' } } },
  },
  reflect: {
    purpose: 'Find teaching points in a chat.',
    input: { trigger: 'turn type', surface: 'room', source: 'discussion context', recentTutorTurns: history,
      reflectionTurns: { id: 'anchor takeaway', role: 'speaker', text: 'conversation evidence' },
      topic: 'chat subject', message: 'reflection request' },
    tools: ['recall'],
    output: { reflection: { overview: 'Tutor observation', takeaways: { messageId: 'turn link', quote: 'annotation anchor', text: 'takeaway display' } } },
  },
  chatNotice: {
    purpose: 'Find teachable slips and reaches after a pause in a chat.',
    input: { turns: { turn: 'local quotation anchor', partner: 'preceding reply for context', learner: 'eligible lines' } },
    output: { points: { turn: 'source message', evidence: 'verbatim lesson anchor', flawedForm: 'substitution or null for a reach',
      form: 'expression to teach', kind: 'target type', gloss: 'target meaning', note: 'lesson context' } },
  },
  notice: {
    purpose: 'Identify productive uses, gaps and confusions.',
    input: { kind: 'occasion', text: 'learner evidence', respondingTo: 'separate quoted material', tutorSaid: 'prior feedback',
      exercise: { prompt: 'visible task', reference: 'expected answer', explanation: 'success criterion' },
      intended: 'forms to assess', knownInText: 'tracked expressions' },
    output: { notice: {
      uses: { form: 'practice signals', kind: 'target type', quality: 'practice priority', note: 'curation evidence' },
      needs: { form: 'target creation', kind: 'target type', gloss: 'target meaning', evidence: 'quote check', note: 'correction lesson' },
      intended: { form: 'target match', outcome: 'practice signals' },
      confusions: { form: 'contrast target', confusedForm: 'contrast distractor', evidence: 'attribution check' },
    } },
  },
  // Graded recall and revision use the same fields with stricter verdict validation.
  feedback: {
    purpose: 'Respond to an attempt and grade unlisted recalls or revisions.',
    input: { trigger: 'open answer or miss', message: 'submission', callbackAvailable: 'can schedule follow-up',
      retryTarget: 'retry eligibility', partsAvailable: 'can focus on a missed part', previousPrompts,
      source: { $: 'serialized card', ...cue, kind: 'grading task', expected: 'reference answer', format: 'writing task', instruction: 'revision goal',
        accepted: 'listed alternatives', targets: 'recall objective', explanation: 'intended usage', source: 'encounter' } },
    output: {
      reply: 'attempt review', observation: 'Tutor history', landed: 'writing outcome',
      callback: { form: 'follow-up target', reason: 'callback rationale', recall, kind: 'revision dispatch',
        parts: { form: 'part of the missed answer', reason: 'evidence for practice', recall },
        sentence: 'revision prompt', instruction: 'revision direction', point: 'revision objective',
        issueParts: 'slip validation', fixes: 'repair validation' },
      retry: { choice: 'retry scheduling', reason: 'retry judgment' },
      valid_alternative: { answer: 'graded answer check', reason: 'grade evidence and fallback reply' },
      ambiguous_cue: { answer: 'answer check', reason: 'ambiguity record',
        learnerReading: 'answer evidence', intendedReading: 'answer evidence' },
    },
  },
  reveal: {
    purpose: 'Give a memory hook after Show me.',
    input: { card: { ...cue, expected: 'revealed answer', explanation: 'sense', targets: 'learning goal', encounter: 'personal context' } },
    output: { reply: 'revealed card' },
  },
  practiceGen: {
    purpose: 'Write one practice card for the selected focus.',
    input: { trigger: 'unused', surface: 'practice mode', message: 'task', target, ...writer, previousPrompts,
      learnerRequests: { title: 'requested subject', detail: 'learner aim', message: 'original request' },
      difficulty: 'known obstacle', compareForms: 'distinguish the forms in one situation', taughtWith: 'avoid taught sentences',
      encounter: 'personal context', allowedForms: 'eligible card types', requestedOpenFormat: 'comparison format',
      choiceContrast: { target: 'correct option', confusedForms: 'observed distractors' } },
    output: { reply: 'unused', action },
    openWriting: {
      input: { openWriting: { material: 'freshness', readingRole: 'respond to a passage or invite use of a saved expression', recentPrompts: 'avoid repetition',
        preferences: { description: 'topics to downplay', daysAgo: 'preference recency' } } },
      output: { everydayQuestion: 'material fallback check' },
    },
  },
  topicPreference: {
    purpose: 'Name the topic the learner wants less often.',
    input: { selectedPrompt: 'disliked topic', earlierOpenPrompts: 'find common ground' },
    output: { topicDescription: 'writing preferences' },
  },
  teach: {
    purpose: 'Introduce one expression through a short lesson.',
    input: { trigger: 'unused', target: { ...target, encounter: 'original use' }, ...writer },
    output: { beats: { id: 'beat validation', parts: { kind: 'lesson layout', text: 'lesson copy', pinyin: 'reading aid' } } },
  },
  contrastLesson: {
    purpose: 'Teach a distinction anchored in an encounter and check it later in a new situation.',
    input: { forms: 'ordered pair', onlyFirstMet: 'anchor the comparison in the first expression', focus: 'specific distinction', encounter: 'original context', previousPrompts, preparationRetry },
    output: { contrastLesson: { first: contrastExample, second: contrastExample, overlap: 'shared uses',
      quiz: { prompt: 'one situation shown once for choice', firstFits: 'answer and ambiguity check', secondFits: 'answer and ambiguity check',
        explanation: 'answer review' } } },
  },
  correctionLesson: {
    purpose: 'Teach a repair to the learner’s own line and test it later.',
    input: { target: { ...correction, previousPrompts }, ...writer },
    output: { correctionLesson: { quote: 'lesson opening', meaning: 'intention beat', change: 'explain the wording in corrected',
      corrected: 'model sentence', contrast: { role: 'contrast framing', sentence: 'contrast example', meaning: 'contrast translation' },
      recall: { ...recall, answer: 'grader' } } },
  },
  refresh: {
    purpose: 'Pair recognition in context with later recall.',
    input: { target: { ...target, encounter: 'original use', previousPrompts, taughtWith: 'avoid taught sentences' }, ...writer },
    output: { refresh: { sentence: 'refresh card', note: 'help disclosure', recall } },
  },
  wordVariant: {
    purpose: 'Retry a missed word in a different sentence.',
    input: { target: { form: 'answer', gloss: 'sense', pinyin: 'reading', original: { ...cue, explanation: 'original usage' }, previousPrompts } },
    output: { wordVariant: { sentence: 'one situation shown once for local blanking', hint: 'card cue', translation: 'translation disclosure',
      pinyin: 'reading check', accepted: 'individually valid alternatives', explanation: 'answer review' } },
  },
  curate: {
    purpose: 'Choose Daily mix additions from unpractised subjects, mistakes and requests.',
    input: {
      vacancies: 'maximum discretionary additions',
      asOf: 'evidence cutoff', today: 'learning day', excluded: 'unavailable forms', knownContrasts: 'pairs the learner already knows',
      recentSkips: { at: 'recency', exercise: 'skipped task kind', prompt: 'cue shown', forms: 'expressions practised' },
      candidates: {
        id: 'group membership', learnerRequest: 'required practice aim', label: 'subject', forms: 'expressions', sources: 'origin signals', events: 'join evidence',
        mistake: { kind: 'what reopened the subject', event: 'join the relevant evidence' },
        target: { kind: 'expression type', gloss: 'meaning', pinyin: 'reading', origin: 'provenance', createdAt: 'age', correction },
        practice: { recallScheduled: 'journal owns recall and refresh', newLesson: 'lesson available', correction: 'repair available',
          refresh: 'refresh available', contrast: 'contrast available' },
        admission: 'prior eligibility', readCheck: { form: 'recognition target', meaning: 'sense', pinyin: 'reading',
          context: 'recognition cue', contextStart: 'which occurrence' },
        material: { source: 'writing topic', reading: 'passage available' },
        lessOfTheseTopics: { description: 'topic preference', at: 'preference age' },
        observation: { seq: 'join evidence', line: 'observed difficulty' },
        messageSaves: { at: 'save recency', sentence: 'conversation context', author: 'message author', note: 'learner note' },
        practiceSaves: { at: 'save recency', sentence: 'practice context', note: 'learner note' },
        readingSaves: { at: 'save recency', source: { documentId: 'match lookup', title: 'reading', sentence: 'saved usage' } },
        lookups: { ...lookups, source: lookupSource }, lookupCardEvents: 'related attempts',
        teaching: { id: 'cite receipt', objective: 'match focus', excerpt: 'what was taught' },
        prior: { at: 'decision age', decision: 'previous disposition', focus: 'prior goal', rationale: 'previous reasoning',
          infeasibilityReason: 'why the journal could not prepare that selection, to reconsider grouping or introduction' },
      },
      evidence: {
        seq: 'event link', at: 'recency', kind: 'event type', surface: 'setting', text: 'learner contribution or selected text',
        targets: 'intended expressions', respondingTo: 'distinguish quotation', tutorSaid: 'prior feedback',
        signals: { form: 'expression', role: 'use or gap', confusedForms: 'contrast evidence', quote: 'attribution', note: 'interpretation' },
        forms: 'outside expressions', difficulty: 'learning point', explicitSave: 'save intent',
        triage: { words: 'lexical interest', material: 'writing opportunity', reason: 'routing rationale',
          corrections: { form: 'repair', kind: 'expression type', gloss: 'meaning', evidence: 'attribution', flawedForm: 'slip', note: 'diagnosis' } },
        intent: 'intake purpose', sent: 'submission',
        intake: { explicit: 'save intent', sent: 'submission', context: 'usage', replies: 'clarifications', explanation: 'prior help',
          decisions: { form: 'candidate', admit: 'eligibility', reason: 'prior rationale' } },
        sentences: 'taught examples', correction, readingSense: { ...sense, source: lookupSource },
        sentence: 'refresh example', help: 'help requested', form: 'reminder target', meaning: 'reminder sense',
        exercise: 'card type', format: 'writing task', correct: 'grade', outcome: 'attempt result',
        recognition: 'self-report', taught: 'prior instruction', reference: 'expected answer',
      },
    },
    output: { additions: { members: 'group candidate IDs', focus: 'writer objective', taughtAt: 'teaching receipt check',
      objectives: 'practice planning', introduction: 'renderer choice', pair: 'two expressions to teach together', rationale: 'decision history' } },
  },
  judgeImport: {
    purpose: 'Distinguish a readable page from a blocked import.',
    input: { title: 'page subject', paragraphs: 'readability evidence' },
    output: { verdict: 'import gate', quote: 'obstacle verification' },
  },
  decideReaderCard: {
    purpose: 'Accept a matching reading and sense or defer to contextual lookup.',
    input: { state: { ...passage, passage: 'inline or named occurrence', word: 'named focus',
      candidate: 'single reading, label and notes' }, options: { id: 'choice key', label: 'yes/no or readings, labels and notes' } },
    output: decision,
  },
  runModel: {
    purpose: 'Explain the tapped or selected text in context.',
    input: { ...passage, kind: 'tap or selection', suggestedSpan: 'boundary hint' },
    output: { span: 'reader highlight', pinyin: 'lookup pronunciation', gloss: 'lookup meaning', chunks: 'selection grouping' },
  },
  judgeReaderGrowth: {
    purpose: 'Link an occurrence, add a reusable sense or keep it local.',
    input: { ...passage, gesture: 'tap, selection or Stash', context: 'submitted situation', replies: 'clarification evidence',
      displayedAnswer: { span: 'displayed boundary', pinyin: 'proposed reading', gloss: 'proposed meaning', chunks: 'proposed grouping' },
      candidates: { wordId: 'unused', senseId: 'link key', pinyin: 'compare reading', label: 'compare sense', notes: 'sense limits' } },
    output: { decision: { kind: 'catalog commit', senseId: 'link verification', pinyin: 'new reading',
      label: 'new gloss', notes: 'sense menu', reason: 'growth receipt' } },
  },
  apiJudge: {
    purpose: 'Review English glosses for natural wording.',
    input: { senseId: 'match verdict', gloss: 'English to review' },
    output: { results: { senseId: 'batch matching', verdict: { $: 'review cache', reason: 'gloss report', rewrite: 'gloss report' } } },
  },
  runRecallShadow: {
    purpose: 'Compare binary and four-way judgments of a typed miss.',
    input: { state: { passage: 'sentence with marked answer', cue: 'requested meaning', translation: 'opened translation',
      accepted: 'meaning examples' }, options: { id: 'verdict key', label: 'grading criteria' } },
    // Both providers parse a shared response schema for their different question types.
    output: decision,
    binaryOutput: { answers: { type: 'decision parser', name: 'selection check', probability: 'binary winner selection',
      choice: 'choice parser', confidence: 'unused', probabilities: { value: 'option match', probability: 'choice distribution' } } },
  },
} satisfies Record<SituationName, Call> & Record<string, Call>;
