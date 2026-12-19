// The default journal for development: a short, realistic week replayed through
// the offline tutor, so the fixture always matches the current journal shape.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { readerLedger } from './reader-ledger.ts';
import type { TurnContext } from './tutor.ts';

const offline = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => {
    const result = demoTutor(ctx);
    // Keep a deliberately ambiguous earlier attempt for the feedback ledger.
    const card = result.action?.exercise;
    if (ctx.trigger === 'ask' && card?.answer === '让人觉得' && 'hint' in card) {
      card.hint = 'makes you feel';
      card.translation = 'The empty station makes you feel a little uneasy.';
    }
    return result;
  },
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};

type Journal = ReturnType<typeof openJournal>;
type State = Awaited<ReturnType<Journal['act']>>;

// Waits for background word preparation, picture considerations and practice cards.
async function settle(j: Journal) {
  for (let i = 0; i < 100; i++) {
    if (!j.busy()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('Fixture background work did not finish.');
}

// The same stable reading snapshots can be revisited after a fixture rebuild.
async function seedReadingLookups(j: Journal, path: string) {
  const article = await j.act({
    id: randomUUID(), type: 'importReading', url: 'https://example.org/stage-carpet',
    pastedText: [
      '戏台上的红毯',
      '开戏前，师傅在台上铺了一块红毯，说这块毛织的毯子叫氍毹。',
      '散场以后，我帮师傅把氍毹卷好，收进后台的樟木箱里。',
    ].join('\n'),
  });
  if (!article.documentId) throw new Error('Fixture reading import has no document ID.');
  const ledger = readerLedger(path);
  const seeded = new Set([...ledger.rows()].flatMap(row =>
    'fixtureOccurrence' in row.result.evidence ? [row.result.evidence.fixtureOccurrence] : []));
  // Space encounter times so rebuilding the fixture always picks the same latest sentence.
  let gestureTime = Date.now() - 7_000;
  function lookup(documentId: string, blockId: string, form: string, pinyin: string, gloss: string) {
    const text = j.readingParagraphs(documentId)?.find(block => block.id === blockId)?.text;
    const start = text?.indexOf(form) ?? -1;
    if (!text || start < 0) throw new Error('Missing fixture occurrence of ' + form);
    const fixtureOccurrence = [documentId, blockId, form].join('/');
    if (seeded.has(fixtureOccurrence)) return;
    const end = start + form.length;
    gestureTime += 1000;
    ledger.record({
      documentId, blockId, endBlockId: blockId, trigger: 'gesture', startedAt: new Date(gestureTime).toISOString(),
      sourceEnd: end, input: { kind: 'selection', text, start, end },
      result: { route: 'authored', start, end, answer: { span: form, pinyin, gloss }, evidence: { fixtureOccurrence } },
    });
  }

  const showEnds = 'The show ends and its audience disperses.';
  const group = 'A group of people.';
  const carpet = 'A woolen carpet, here the one laid on a traditional opera stage.';
  lookup('after-the-show', 'opening', '散场', 'sànchǎng', showEnds);
  lookup(article.documentId, 'p2', '氍毹', 'qúshū', carpet);
  lookup(article.documentId, 'p3', '散场', 'sànchǎng', showEnds);
  lookup(article.documentId, 'p3', '氍毹', 'qúshū', carpet);
  lookup(article.documentId, 'p3', '樟木箱', 'zhāngmùxiāng', 'A chest made of camphor wood.');
  lookup('riverside-kiosk', 'umbrellas', '一群', 'yì qún', group);
  lookup('after-the-show', 'street', '一群', 'yì qún', group);
}

export async function buildFixture(path: string) {
  if (existsSync(path)) rmSync(path);
  mkdirSync(dirname(path), { recursive: true });
  const j = openJournal(path, offline);
  const act = (a: Record<string, unknown>) => j.act({ id: randomUUID(), ...a } as Parameters<Journal['act']>[0]);
  try {
    // An earlier session includes a listed alternative, a tutor credit and an ambiguous cue.
    const recalls = [['责任分配', '分工'], ['毫无关系', '毫不相关'], ['让人觉得', '让我感觉']] as const;
    for (const [form] of recalls)
      await act({ type: 'tutor', message: 'Can you queue some practice for ' + form + '?', surface: 'home', source: '' });
    await act({ type: 'practice', mode: 'Daily mix' });
    for (const [, answer] of recalls) {
      const card = j.get().practice.card;
      if (card?.kind !== 'recall') throw new Error('Expected a queued fixture recall for ' + answer);
      await act({ type: 'answer', cardId: card.id, answer });
      await settle(j); // Let the scripted contrast arrive before leaving this session.
      await act({ type: 'next', cardId: card.id });
    }
    await act({ type: 'practice', mode: 'Past mistakes' });

    // Revisit three passages through the tutor, then write a reply to each queued card.
    const writing = [
      ['riverside-kiosk/opening', '那半杯茶让我觉得刚有人回来过。'],
      ['riverside-kiosk/umbrellas', '下雨了就拿一把伞吧，哪天路过再还就行。'],
      ['after-the-show/opening', '咱们晚点再走吧，我还想和大家唱一会儿。'],
    ] as const;
    for (const [referenceId] of writing)
      await act({ type: 'tutor', message: 'Queue practice for this passage.', surface: 'read', referenceId, source: '' });
    await act({ type: 'practice', mode: 'Daily mix' });
    for (const [, answer] of writing) {
      const card = j.get().practice.card;
      if (card?.kind !== 'open') throw new Error('Expected a queued writing card for ' + answer);
      await act({ type: 'answer', cardId: card.id, answer });
      await act({ type: 'next', cardId: card.id });
    }
    // Put this mix away so the week below opens its own session on the queued 只 exercise.
    await act({ type: 'practice', mode: 'Past mistakes' });

    for (const message of ['我最近在阳台上放了一些鸟食。', '每天早上我都等着鸟来喂，但是它们很小心。', '我只在早上等，因为下午太热了。', '昨天来了两只麻雀，我很开心！'])
      await act({ type: 'chat', message, source: '', threadId: 'first' });
    await act({ type: 'reflect', source: '', threadId: 'first' });
    await act({ type: 'tutor', message: 'Can you queue some practice for 只 and 只是 for later?', surface: 'home', source: '' });

    let s: State = await act({ type: 'newThread', title: '在图书馆' });
    const library = s.threads.find((t: { title: string }) => t.title === '在图书馆')!.id;
    for (const message of ['今天我去图书馆学习，可是我老是 get distracted。', '我看着看着手机就过了一个小时。', '我想去外面透透气。'])
      await act({ type: 'chat', message, source: '', threadId: library });
    // The offline notice recognizes uses of known words. Finish saving 透透气
    // before reflection so its reminder never depends on worker timing.
    await act({ type: 'addWord', text: '透透气', context: '图书馆太闷了' });
    await settle(j);
    await act({ type: 'reflect', source: '', threadId: library });

    for (const [text, context] of [['报备', '朋友说出去玩要跟男朋友报备'], ['分心', ''], ['鸟食', '我最近在阳台上放了一些鸟食。']]) {
      await act({ type: 'addWord', text, ...(context ? { context } : {}) });
      await settle(j);
    }

    s = j.get();
    const doc = s.reading.documents[0];
    const paragraphs = j.readingParagraphs(doc.id)!;
    const first = paragraphs[0];
    await act({ type: 'readingPosition', documentId: doc.id, paragraphId: paragraphs[1].id });
    for (const [quote, message, askTutor] of [['旧报刊亭', 'The green newspaper kiosks by the road — mostly gone now', false], ['青绿色的铁皮被雨冲得发白', '冲得发白 — washed pale by rain. 得 + result, nice image', false], ['我总觉得亭子在等什么人', 'Why 什么人 and not 谁 here?', true]] as const) {
      const start = first.text.indexOf(quote);
      const anchor = { surface: 'read', ownerId: doc.id, startId: first.id, endId: first.id, startOffset: start, endOffset: start + quote.length, quote };
      await act({ type: 'annotationPost', anchor, message, askTutor });
    }
    await settle(j);
    await act({ type: 'addWord', text: '屠龙之技', context: '他自嘲学了一身屠龙之技，却一直用不上。' });
    await settle(j);
    await seedReadingLookups(j, path);
    await j.curate();
    await act({ type: 'practice', mode: 'Daily mix' });
    // The session's next cards are prepared in the background.
    await settle(j);
    return j.get();
  } finally {
    j.close();
  }
}
