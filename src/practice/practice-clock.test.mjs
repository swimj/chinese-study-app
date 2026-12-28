import assert from 'node:assert/strict';
import test from 'node:test';
import { practiceClock, IDLE_MS } from '../../public/practice-clock.js';

test('four active minutes survive repeated renders, then idle stops exactly at the deadline', () => {
  const saved = [];
  const clock = practiceClock(interval => saved.push(interval));
  clock.show('mix', 0);
  for (const minute of [1, 2, 3, 4]) clock.activity(minute * 60_000);
  assert.deepEqual(clock.report(240_000), { sessionId: 'mix', startMs: 0, endMs: 240_000 });
  clock.show('mix', 350_000);
  clock.flush(490_000); // a delayed timer must not credit the idle gap
  clock.flush(550_000);
  clock.activity(600_000);
  clock.show(undefined, 605_000);
  clock.activity(620_000);
  assert.deepEqual(saved, [
    { sessionId: 'mix', startMs: 0, endMs: 240_000 + IDLE_MS },
    { sessionId: 'mix', startMs: 600_000, endMs: 605_000 },
  ]);
  assert.equal(clock.report(630_000), undefined);
});

test('a return starts a new interval, including when activity precedes a delayed idle checkpoint', () => {
  const saved = [];
  const clock = practiceClock(interval => saved.push(interval));
  clock.show('mix', 10);
  clock.show(undefined, 110);
  clock.show(undefined, 120);
  clock.show('mix', 1000);
  clock.activity(200_000);
  clock.show('review', 202_000);
  clock.flush(203_000);
  assert.deepEqual(saved, [
    { sessionId: 'mix', startMs: 10, endMs: 110 },
    { sessionId: 'mix', startMs: 1000, endMs: 1000 + IDLE_MS },
    { sessionId: 'mix', startMs: 200_000, endMs: 202_000 },
    { sessionId: 'review', startMs: 202_000, endMs: 203_000 },
  ]);
});
