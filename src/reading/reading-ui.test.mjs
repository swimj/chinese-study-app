import assert from 'node:assert/strict';
import test from 'node:test';
import { afterLookupPaint } from '../../public/annotations.js';
import { paragraphAtScroll, renderReadingFolio } from '../../public/reading.js';

test('the reader folio links to the current web source and clears it when switching readings', () => {
  const folio = {
    ownerDocument: { createElement: tag => ({ tag }) },
    replaceChildren(...nodes) { this.children = nodes; },
    append(...nodes) { this.children.push(...nodes); },
  };
  const kind = 'Imported reading';
  for (const sourceUrl of ['https://books.example.org/read?id=12', 'http://example.net/chapter/2']) {
    renderReadingFolio(folio, { kind, sourceUrl });
    const link = folio.children.find(node => node.tag === 'a');
    assert.deepEqual(link, {
      tag: 'a', textContent: new URL(sourceUrl).hostname, href: sourceUrl,
      target: '_blank', rel: 'noopener noreferrer',
    });
  }
  for (const reading of [
    { kind: 'Short story' }, { kind, importMethod: 'pdf' }, { kind, sourceUrl: '/chapter/3' },
    { kind, sourceUrl: 'javascript:void(0)' }, { kind, sourceUrl: 'ftp://example.org/book' },
  ]) {
    renderReadingFolio(folio, reading);
    assert.deepEqual(folio.children, [reading.kind]);
  }
});

test('a bookmark snapshots the visible paragraph as the reader scrolls either way', () => {
  const scroller = { scrollTop: 0, clientHeight: 300, scrollHeight: 900, getBoundingClientRect: () => ({ top: 60 }) };
  const rows = new Map(['first', 'second', 'third', 'last'].map((id, i) => [
    id, { getBoundingClientRect: () => ({ top: 60 + 150 + i * 230 - scroller.scrollTop }) },
  ]));
  const snapshot = () => paragraphAtScroll(scroller, rows, 'first');
  assert.equal(snapshot(), 'first'); // The title is still above the first paragraph.
  scroller.scrollTop = 510;
  assert.equal(snapshot(), 'third');
  scroller.scrollTop = 280;
  assert.equal(snapshot(), 'second');
  scroller.scrollTop = 600;
  assert.equal(snapshot(), 'last'); // Reached the end even with the last paragraph below the reading line.

  scroller.scrollTop = 0;
  scroller.clientHeight = scroller.scrollHeight;
  assert.equal(paragraphAtScroll(scroller, rows, 'second'), 'second'); // The whole reading fits at its restored place.
});

test('lookup timing includes a paint opportunity and skips answers that become hidden or are replaced', t => {
  const frames = [];
  const oldRequestAnimationFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  t.after(() => {
    if (oldRequestAnimationFrame) globalThis.requestAnimationFrame = oldRequestAnimationFrame;
    else delete globalThis.requestAnimationFrame;
  });
  let now = 100;
  t.mock.method(performance, 'now', () => now);

  const reported = [];
  let visible = true;
  const measure = () => afterLookupPaint(46, () => visible, ms => reported.push(ms));
  measure();
  frames.shift()();
  assert.deepEqual(reported, []);
  now = 115.6;
  frames.shift()();
  assert.deepEqual(reported, [70]);

  // An answer that becomes hidden either before or after the first frame is skipped.
  for (const framesBeforeHide of [0, 1]) {
    visible = true;
    measure();
    if (framesBeforeHide) frames.shift()();
    visible = false;
    frames.shift()();
    assert.deepEqual(frames, []);
    assert.deepEqual(reported, [70]);
  }

  measure();
  assert.deepEqual(frames, []);
});
