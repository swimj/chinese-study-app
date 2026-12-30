import assert from 'node:assert/strict';
import test from 'node:test';
test('real SDK runs each situation with its own schema and instructions, uses recall and isolates casual chat', async () => {
  process.env.OPENAI_API_KEY = 'placeholder';
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1/v1';
  process.env.OPENAI_AGENTS_DISABLE_TRACING = '1';
  const requests = [];
  let replies = [];
  const plain = (text) => ({
    type: 'message',
    role: 'assistant',
    status: 'completed',
    id: 'msg_1',
    content: [{ type: 'output_text', annotations: [], text }],
  });
  const structured = (output) => plain(JSON.stringify(output));
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /^http:\/\/127\.0\.0\.1:1\/v1\/responses$/);
    const req = JSON.parse(options.body);
    requests.push(req);
    assert.equal(req.store, false);
    const out = replies.shift();
    assert(out, 'unexpected model turn');
    const response = {
      id: 'resp_' + requests.length,
      object: 'response',
      status: 'completed',
      output: [out],
      usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
    };
    if (req.stream) {
      const events = [
        ...Array.from(out.content?.[0]?.text ?? '').map(delta => ({ type: 'response.output_text.delta', delta, item_id: out.id, output_index: 0 })),
        { type: 'response.completed', response },
      ];
      return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    return Response.json(response);
  };
  const { tutorTurn, friendTurn } = await import('./tutor.ts');
  const { validateTurn, voice } = await import('./situations/index.ts');
  const input = {
    trigger: 'ask',
    message: 'fixture',
    surface: 'read',
    source: 'example',
    tutorHistory: [{ role: 'user', text: 'tutor-only context' }],
    chatHistory: [{ role: 'user', text: 'chat-only context' }],
    topic: 'Watching birds',
    lookupPractice: () => ({ pending: [{ title: 'An exercise', prompt: 'queued example' }], active: [{ title: 'Active', prompt: 'active example' }], requests: [] }),
    previousPrompts: ['previous exercise'],
    recentReadings: ['selected paragraph'],
    saved: [{ kind: 'Note', title: 'sample observation', detail: 'from a page' }],
    annotations: [{ role: 'user', text: 'my margin question', source: 'The river', quote: '河边' }],
  };
  const required = (req) => req.text.format.schema.required.toSorted();
  const userPayload = (req) => JSON.parse(req.input.find((item) => item.role === 'user').content);
  function assertFocusedRequest(req) {
    assert.deepEqual(req.tools ?? [], []);
    assert.doesNotMatch(req.instructions, /Use recall when|Consult recall|recent tutor exchanges|earlier tutor exchanges/);
    assert.doesNotMatch(JSON.stringify(req.input), /tutor-only context|chat-only context|Watching birds|selected paragraph/);
    for (const key of ['recentTutorTurns', 'recentChatTurns', 'topic']) assert.ok(!(key in userPayload(req)));
  }
  replies = [
    {
      type: 'function_call',
      call_id: 'call_1',
      id: 'fc_1',
      name: 'recall',
      arguments: JSON.stringify({ query: 'sample', from: 'saved' }),
      status: 'completed',
    },
    structured({ reply: 'One reply.', action: null }),
  ];
  assert.deepEqual(await tutorTurn(input), { reply: 'One reply.', action: null });
  assert.equal(requests[0].model, 'gpt-6.2-sol');
  assert.equal(requests[0].text.format.type, 'json_schema');
  assert.deepEqual(required(requests[0]), ['action', 'reply']);
  // Every situation speaks as the same tutor and carries only its own instructions.
  assert.ok(requests[0].instructions.startsWith(voice));
  assert.match(requests[0].instructions, /On ask, first answer/);
  assert.match(requests[0].instructions, /free writing in practice.*Suggest a focused alternative.*Leave action null/);
  assert.doesNotMatch(requests[0].instructions, /On reflect|On wordIntake|On miss|On practice,/);
  assert.match(JSON.stringify(requests[1].input), /sample observation/);
  const ask = userPayload(requests[0]);
  assert.deepEqual(ask.recentTutorTurns, input.tutorHistory);
  assert.doesNotMatch(JSON.stringify(requests[0]), /practiceStatus|queued example|active example|How to write each form/);
  assert.doesNotMatch(JSON.stringify(requests[0].text.format.schema), /exercise|choices|accepted/);
  replies = [
    { type: 'function_call', call_id: 'call_lookup', id: 'fc_lookup', name: 'lookup_practice', arguments: '{}', status: 'completed' },
    structured({ reply: 'Waiting.', action: null }),
  ];
  await tutorTurn({ ...input, message: 'Is there an exercise?' });
  assert.match(JSON.stringify(requests.at(-1).input), /queued example.*active example/);
  assert.deepEqual(ask.recentReadings, input.recentReadings);
  assert.doesNotMatch(requests[0].instructions, /captureTask/);
  assert.equal(ask.recentChatTurns, undefined);
  assert.equal(ask.previousPrompts, undefined);
  // Drive both reading paths from the journal through the real SDK serializer.
  const { openJournal } = await import('../journal.ts');
  const { demoTutor } = await import('../practice/practice.ts');
  for (const [type, whole] of [['annotationPost', false], ['tutor', false], ['annotationPost', true], ['tutor', true]]) {
    const journal = openJournal(':memory:', {
      mode: 'demo', friend: async () => '好。',
      tutor: async ctx => ctx.trigger === 'ask' ? tutorTurn(ctx) : demoTutor(ctx),
    });
    try {
      const documentId = 'riverside-kiosk', paragraphId = 'opening';
      const passage = journal.readingParagraphs(documentId)[0].text;
      await journal.act({ id: crypto.randomUUID(), type: 'readingPosition', documentId, paragraphId });
      const quote = whole ? passage : '搁着', startOffset = passage.indexOf(quote);
      replies = [structured({ reply: 'It means resting on the sill.', action: null })];
      await journal.act({ id: crypto.randomUUID(), type, message: 'What does this mean?',
        ...(type === 'annotationPost'
          ? { askTutor: true, anchor: { surface: 'read', ownerId: documentId, startId: paragraphId, endId: paragraphId,
            quote, startOffset, endOffset: startOffset + quote.length } }
          : { surface: 'read', referenceId: documentId + '/' + paragraphId, source: 'Selected text: ' + quote }),
      });
      const request = requests.at(-1);
      const payload = userPayload(request);
      assert.ok(payload.source.includes(passage));
      assert.ok(payload.source.includes('Selected text: ' + quote));
      assert.equal(JSON.stringify(request).split(passage).length - 1, 1, type);
      assert.ok(!('readingContext' in payload));
    } finally {
      journal.close();
    }
  }

  const captureInput = {
    ...input, trigger: 'capture', surface: 'home', message: '这本书值得再读一遍。', source: 'Book club',
  };
  const captureResult = { kind: 'clarify', question: 'Which part would you like to explore?' };
  replies = [structured({ capture: captureResult })];
  assert.deepEqual(validateTurn('capture', await tutorTurn(captureInput), captureInput), captureResult);
  const captureRequest = requests.at(-1);
  assert.deepEqual(required(captureRequest), ['capture']);
  assert.deepEqual(captureRequest.tools ?? [], []);
  assert.equal(captureRequest.input.find(item => item.role === 'user').content,
    JSON.stringify({ message: captureInput.message, source: captureInput.source }));
  replies = [
    {
      type: 'function_call',
      call_id: 'call_annotation',
      id: 'fc_annotation',
      name: 'recall',
      arguments: JSON.stringify({ query: '河边', from: 'annotations' }),
      status: 'completed',
    },
    structured({ reply: 'You asked about the river.', action: null }),
  ];
  await tutorTurn(input);
  assert.match(JSON.stringify(requests.at(-1).input), /my margin question/);
  const callback = { form: '赶不上', reason: 'They needed to say they would be too late.',
    recall: { prompt: '我们恐怕____了。', hint: 'won’t make it in time', translation: 'I’m afraid we won’t make it in time.', accepted: ['趕不上'], explanation: '赶不上 means we cannot get there in time.' } };
  replies = [structured({ reply: 'You could say 赶不上末班车.', observation: 'Specific insight.', landed: true, callback,
    valid_alternative: { answer: 'An irrelevant label.', reason: 5 } })];
  const answer = { ...input, trigger: 'answer', callbackAvailable: true };
  const judged = validateTurn('feedback', await tutorTurn(answer), answer);
  assert.equal(judged.observation, 'Specific insight.');
  assert.equal(judged.landed, true);
  assert.deepEqual(judged.callback, callback);
  assert.equal(judged.valid_alternative, null);
  assertFocusedRequest(requests.at(-1));
  assert.equal(userPayload(requests.at(-1)).callbackAvailable, true);
  assert.deepEqual(required(requests.at(-1)), ['ambiguous_cue', 'callback', 'landed', 'observation', 'reply', 'retry', 'valid_alternative']);
  assert.match(requests.at(-1).instructions, /On miss the learner is still practicing/);
  assert.equal(userPayload(requests.at(-1)).practiceStatus, undefined);
  // Exercise the real SDK parser as well as validation against the submitted text.
  const miss = { ...input, trigger: 'miss', message: '让我感觉', retryTarget: '让人觉得', source: JSON.stringify({
    kind: 'recall', prompt: 'A scene that makes you feel uneasy.', expected: '让人觉得', accepted: [],
    explanation: '让人觉得 describes the impression a place gives people.', source: 'Station', targets: ['让人觉得'],
  }) };
  const reaction = '让我感觉 describes your own reaction.';
  const valid = { answer: miss.message, reason: 'The speaker can describe their own reaction.' };
  const ambiguous = { answer: miss.message, learnerReading: 'Speak as the person present.',
    intendedReading: 'Describe the feeling generally.', reason: 'The cue leaves the speaker open.' };
  const modelFeedback = { reply: reaction, observation: null, landed: null, callback: null, retry: null };
  for (const [alternativeOutput, cueOutput, expectedCue] of [
    [valid, ambiguous, ambiguous],
    [valid, { ...ambiguous, learnerReading: '  ' }, null],
    [null, { ...ambiguous, answer: '别人感觉' }, null],
  ]) {
    replies = [structured({ ...modelFeedback, valid_alternative: alternativeOutput, ambiguous_cue: cueOutput })];
    const output = validateTurn('feedback', await tutorTurn(miss), miss);
    assert.equal(output.reply, reaction);
    assert.deepEqual(output.valid_alternative, alternativeOutput);
    assert.deepEqual(output.ambiguous_cue, expectedCue);
  }
  assertFocusedRequest(requests.at(-1));
  assert.equal(userPayload(requests.at(-1)).source, miss.source);
  for (const invalid of [{ answer: miss.message, reason: 5 }, { answer: miss.message, reason: ' ' }]) {
    replies = [structured({ ...modelFeedback, valid_alternative: invalid, ambiguous_cue: null })];
    await assert.rejects(tutorTurn(miss), /final assistant output did not match the expected schema/);
  }
  replies = [structured({ ...modelFeedback, valid_alternative: { ...valid, answer: '我感觉' }, ambiguous_cue: ambiguous })];
  const wrongEcho = await tutorTurn(miss);
  assert.throws(() => validateTurn('feedback', wrongEcho, miss), /did not echo the typed recall answer/);

  const choice = { ...miss, retryTarget: undefined,
    source: JSON.stringify({ ...JSON.parse(miss.source), kind: 'choice' }) };
  replies = [structured({ ...modelFeedback, valid_alternative: { ...valid, reason: 5 }, ambiguous_cue: ambiguous })];
  const choiceFeedback = validateTurn('feedback', await tutorTurn(choice), choice);
  assert.equal(choiceFeedback.reply, reaction);
  assert.equal(choiceFeedback.valid_alternative, null);
  assert.equal(choiceFeedback.ambiguous_cue, null);

  const release = { choice: 'release', reason: 'The cue asks for a personal impression.' };
  for (const retry of [release, { ...release, choice: 'skip' }, { choice: 'release', reason: '  ' }, null]) {
    replies = [structured({ reply: reaction, observation: null, landed: null, callback: null,
      valid_alternative: valid, ambiguous_cue: null, retry })];
    const output = validateTurn('feedback', await tutorTurn(miss), miss);
    assert.deepEqual(output.retry, retry === release ? release : null);
    assert.deepEqual(output.valid_alternative, valid);
    assert.equal(output.reply, reaction);
    assert.equal(userPayload(requests.at(-1)).retryTarget, miss.retryTarget);
  }
  const reveal = { ...input, trigger: 'reveal', reveal: {
    prompt: 'Restore damaged footage.', expected: '修复', explanation: 'Restore something damaged.',
    targets: ['修复'], encounter: 'Reading about an old film that was restored.',
  } };
  const hook = { reply: 'Picture scratches disappearing frame by frame in an old film: 修复。' };
  replies = [structured(hook)];
  const beforeReveal = requests.length;
  assert.deepEqual(validateTurn('reveal', await tutorTurn(reveal), reveal), hook);
  const revealRequest = requests.at(-1);
  assert.equal(requests.length, beforeReveal + 1);
  assertFocusedRequest(revealRequest);
  assert.deepEqual(required(revealRequest), ['reply']);
  assert.ok(revealRequest.instructions.startsWith(voice));
  assert.deepEqual(userPayload(revealRequest), { card: reveal.reveal });
  const reflectionTurns = Array.from({ length: 15 }, (_, i) => ({
    id: 'anchor-' + i,
    text: 'Learner message ' + i,
    role: 'user',
  }));
  const reflection = {
    overview: 'Overview.',
    takeaways: [{ messageId: 'anchor-0', quote: 'Learner message 0', text: 'An observation.' }],
  };
  replies = [structured({ reflection })];
  const reflectInput = { ...input, trigger: 'reflect', reflectionTurns };
  assert.deepEqual(validateTurn('reflect', await tutorTurn(reflectInput), reflectInput).reflection, reflection);
  assert.deepEqual(required(requests.at(-1)), ['reflection']);
  assert.deepEqual(userPayload(requests.at(-1)).reflectionTurns, reflectionTurns);
  replies = [structured({ reply: '', observation: null, landed: null, callback: null })];
  assert.deepEqual(await tutorTurn(choice), {
    reply: '', observation: null, landed: null, callback: null, retry: null, valid_alternative: null, ambiguous_cue: null,
  });
  replies = [
    structured({
      reply: 'Try this.',
      action: {
        kind: 'practice',
        title: 'Distinction',
        detail: 'Example.',
        exercise: {
          kind: 'choice',
          choices: ['词一', '词二'],
          accepted: [],
          prompt: '测试',
          answer: '词三',
          explanation: 'Example.',
        },
      },
    }),
  ];
  const practice = { ...input, trigger: 'practice' };
  const invalid = await tutorTurn(practice);
  assert.throws(() => validateTurn('practiceGen', invalid, practice), /invalid contrast/);
  assert.deepEqual(required(requests.at(-1)), ['action', 'reply']);
  assert.match(JSON.stringify(requests.at(-1).text.format.schema), /"const":"practice"|"enum":\["practice"\]/);
  assertFocusedRequest(requests.at(-1));
  assert.deepEqual(userPayload(requests.at(-1)).previousPrompts, input.previousPrompts);
  assert.doesNotMatch(requests.at(-1).instructions, /open writing|requestedOpenFormat|• open|choose express/i);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).text.format.schema), /"open"|"express"|"revise"/);
  await assert.rejects(tutorTurn({ ...practice, exerciseForms: ['open'] }), /disabled/);
  const nudge = { ...input, trigger: 'topicPreference', source: '你常去哪里散步？', previousPrompts: ['出门买菜之前，你会列清单吗？'] };
  replies = [structured({ topicDescription: 'Taking walks' })];
  assert.equal(validateTurn('topicPreference', await tutorTurn(nudge), nudge), 'Taking walks');
  assert.deepEqual(userPayload(requests.at(-1)), { selectedPrompt: nudge.source, earlierOpenPrompts: nudge.previousPrompts });
  const wordIntake = { text: '蜘', context: '蜘蛛', history: [], localWords: [], senses: [] };
  const wordDecision = { kind: 'clarify', question: 'Study the whole word 蜘蛛?', suggestions: ['蜘蛛'] };
  replies = [structured({ wordDecision })];
  const intake = { ...input, trigger: 'wordIntake', message: wordIntake.text, source: wordIntake.context, wordIntake };
  assert.deepEqual(validateTurn('wordIntake', await tutorTurn(intake), intake).wordDecision, wordDecision);
  assert.deepEqual(required(requests.at(-1)), ['wordDecision']);
  assertFocusedRequest(requests.at(-1));
  assert.deepEqual(userPayload(requests.at(-1)), { wordIntake });
  assert.doesNotMatch(JSON.stringify(requests.at(-1).text.format.schema), /"oneOf"/);
  const clarified = { ...wordIntake, history: [{ question: wordDecision.question, suggestions: wordDecision.suggestions, reply: 'Yes' }] };
  const ready = { kind: 'ready', words: [{ title: '蜘蛛', pinyin: 'zhīzhū', meaning: 'spider', example: '有蜘蛛。',
    translation: 'There is a spider.', reuseId: null, sense: 'occurrence', alternative: null }], explanation: '蜘蛛 means spider.', saveRequested: false };
  replies = [structured({ wordDecision: ready })];
  assert.deepEqual((await tutorTurn({ ...intake, wordIntake: clarified })).wordDecision, ready);
  assert.deepEqual(userPayload(requests.at(-1)), { wordIntake: clarified });
  // Split the structured response on every character, including JSON escapes.
  // The note itself stays internal even when a whole action was returned.
  const note = { kind: 'note', title: 'Internal title', detail: 'Internal detail' };
  const spoken = '记住了。\nYou said "maybe" and a backslash: \\.';
  replies = [
    { type: 'function_call', id: 'fc_stream', call_id: 'call_stream', name: 'recall',
      arguments: JSON.stringify({ query: 'sample', from: 'saved' }), status: 'completed' },
    structured({ reply: spoken, action: note }),
  ];
  const tutorDeltas = [];
  assert.deepEqual(await tutorTurn(input, delta => tutorDeltas.push(delta)), { reply: spoken, action: note });
  assert.equal(tutorDeltas.join(''), spoken);
  assert.ok(tutorDeltas.length > 2);
  assert.deepEqual(required(requests.at(-1)), ['action', 'reply']);
  assert.equal(requests.at(-1).stream, true);
  for (const photo of [false, true]) {
    const captureTask = { intent: 'understanding', response: 'My reading' };
    const focus = photo ? { x: 0.2, y: 0, width: 0.4, height: 0.5 } : undefined;
    const guided = { ...input, trigger: 'guidedAsk', captureTask, focus,
      image: photo ? Buffer.from('pixels') : undefined, message: photo ? '' : '这本书值得看。' };
    const chunks = [];
    replies = [structured({ reply: spoken })];
    assert.deepEqual(await tutorTurn(guided, chunk => chunks.push(chunk)), { reply: spoken });
    assert.equal(chunks.join(''), spoken);
    assert.ok(chunks.length > 2);
    const request = requests.at(-1);
    assert.equal(request.stream, true);
    assert.deepEqual(required(request), ['reply']);
    assert.deepEqual(Object.keys(request.text.format.schema.properties), ['reply']);
    assert.deepEqual(request.tools ?? [], []);
    assert.doesNotMatch(JSON.stringify(request), /practiceStatus|queued example|exercise|\baction\b|\bsave\b|queue/i);
    const content = request.input.find(item => item.role === 'user').content;
    if (photo) {
      assert.equal(content[1].image_url, 'data:image/jpeg;base64,' + guided.image.toString('base64'));
      assert.match(request.instructions, /focus/);
    }
    assert.deepEqual(JSON.parse(photo ? content[0].text : content), {
      captureTask, source: guided.source, ...(photo ? { focus } : { message: guided.message }),
    });
  }
  const photoExplore = {
    ...input, trigger: 'photoExplore', image: Buffer.from('fixture image'), message: '',
    source: '', focus: { x: .3, y: .4, width: .2, height: .35 },
    tutorHistory: [
      { role: 'user', text: 'What is this called?', id: 'private', source: 'private' },
      { role: 'assistant', text: 'A shop window is a 橱窗.' },
    ],
  };
  const detail = { reply: 'The red coat is a 大衣.', imageEvidence: { transcription: '', description: 'Coat in a display.' },
    word: { form: '大衣', pinyin: 'dàyī', meaning: 'overcoat', example: '我想试试那件大衣。', translation: 'I’d like to try on that coat.' } };
  replies = [structured({ ...detail, suggestion: null })];
  const beforePhoto = requests.length;
  assert.deepEqual(validateTurn('photoExplore', await tutorTurn(photoExplore), photoExplore), detail);
  assert.equal(requests.length, beforePhoto + 1);
  const photoRequest = requests.at(-1);
  assert.deepEqual(photoRequest.tools ?? [], []);
  assert.deepEqual(required(photoRequest), ['imageEvidence', 'reply', 'suggestion', 'word']);
  const photoContent = photoRequest.input.find(item => item.role === 'user').content;
  assert.equal(photoContent.length, 2);
  assert.equal(photoContent[1].image_url, 'data:image/jpeg;base64,' + photoExplore.image.toString('base64'));
  assert.deepEqual(JSON.parse(photoContent[0].text), { focus: photoExplore.focus,
    photoTurns: photoExplore.tutorHistory.map(({ role, text }) => ({ role, text })) });
  replies = [plain('嗯。')];
  assert.equal(await friendTurn(input), '嗯。');
  assert(!JSON.stringify(requests.at(-1)).includes('sample observation'));
  assert(!JSON.stringify(requests.at(-1)).includes('my margin question'));
  assert(!requests.at(-1).tools?.length);
  const chat = userPayload(requests.at(-1));
  assert.equal(chat.topic, input.topic);
  assert.deepEqual(chat.recentChatTurns, input.chatHistory);
  assert.equal(chat.practiceStatus, undefined);
  assert.equal(chat.recentTutorTurns, undefined);
  replies = [plain('嗯。')];
  const deltas = [];
  assert.equal(await friendTurn(input, text => deltas.push(text)), '嗯。');
  assert.deepEqual(deltas, ['嗯', '。']);
  assert.equal(requests.at(-1).model, 'gpt-6.1-terra');
  assert.equal(requests.at(-1).reasoning?.effort, undefined);
  assert.deepEqual(userPayload(requests.at(-1)), chat);
  assert.equal(requests.at(-1).stream, true);
});

test('offline reflection anchors scoped learner lines and practice respects the requested target', async () => {
  const { demoTutor, demoFriend } = await import('../practice/practice.ts');
  const input = {
    surface: 'Chat',
    source: '',
    message: '你好',
    topic: 'Watching birds',
    chatHistory: [],
    tutorHistory: [],
    saved: [],
  };
  const first = demoFriend(input);
  assert.match(first, /麻雀/);
  assert.notEqual(demoFriend({ ...input, chatHistory: [{ role: 'assistant', text: first }] }), first);
  const reflectionTurns = [
    { id: 'one', role: 'user', text: '我在等着鸟来喂。' },
    { id: 'two', role: 'assistant', text: '在家容易分心吗？' },
    { id: 'three', role: 'user', text: '只在等，好像有点儿不对？' },
  ];
  const reflected = demoTutor({ ...input, trigger: 'reflect', reflectionTurns });
  assert.equal(reflected.action, null);
  assert.match(reflected.reflection.overview, /birds/);
  assert.deepEqual(
    reflected.reflection.takeaways.map((item) => item.messageId),
    ['one', 'three'],
  );
  for (const item of reflected.reflection.takeaways)
    assert(
      reflectionTurns
        .find((turn) => turn.id === item.messageId && turn.role === 'user')
        .text.includes(item.quote),
    );
  const previousPrompts = [];
  for (let i = 0; i < 3; i++) {
    const { action } = demoTutor({ ...input, source: '等着鸟来喂', trigger: 'practice', previousPrompts });
    assert.equal(action.kind, 'practice');
    assert.notEqual(action.exercise.kind, 'open');
    assert(!previousPrompts.includes(action.exercise.prompt));
    previousPrompts.push(action.exercise.prompt);
  }
  assert.equal(demoTutor({ ...input, trigger: 'practice' }).action, null);
  const feedback = demoTutor({ ...input, source: 'Expressing only', message: '我只在等', trigger: 'answer' });
  assert.match(feedback.observation, /只在这儿等/);
  const queued = demoTutor({ ...input, trigger: 'ask', message: 'Can you queue an exercise about 只是?' });
  assert.equal(queued.action.kind, 'practice');
  assert.equal(queued.action.exercise, undefined);
  const lookupPractice = () => ({ pending: [{ title: '只是', prompt: 'Just waiting.' }], active: [], requests: [] });
  const status = demoTutor({ ...input, trigger: 'ask', message: 'Did you queue the exercise about 只是?', lookupPractice });
  assert.match(status.reply, /Waiting for later/);
  assert.equal(status.action, null);
  assert.equal(
    demoTutor({ ...input, trigger: 'ask', message: 'Please save 只是 for study.' }).action.kind,
    'stash',
  );
  assert.equal(
    demoTutor({ ...input, trigger: 'ask', message: 'Note to self: listen for 只是.' }).action.kind,
    'note',
  );
});
