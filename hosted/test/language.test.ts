import assert from 'node:assert/strict';
import test from 'node:test';
import { openLanguageRelease } from '../../src/reading/reader-language-release.ts';
import { installLanguage } from '../language-import.ts';
import { openHostedRelease } from '../language.ts';
import { database } from './database.ts';

test('the worker reads the pinned language release, including aliases and historical senses, without write access', async t => {
  const { worker, admin, migrator, web, importer } = await database(t);
  const previous = process.env.JOURNAL_LANGUAGE_RELEASE;
  process.env.JOURNAL_LANGUAGE_RELEASE = 'v1';
  t.after(() => {
    if (previous === undefined) delete process.env.JOURNAL_LANGUAGE_RELEASE;
    else process.env.JOURNAL_LANGUAGE_RELEASE = previous;
  });
  const source = openLanguageRelease('v1');
  t.after(() => source.close());
  await installLanguage(migrator); // rerun over the template copy
  const target = await openHostedRelease(worker);
  t.after(() => target.close());
  assert.deepEqual(target.identity, source.identity);
  const local = source.generated!, pg = target.generated!;
  for (const form of ['散场', '还', '一个', '學會', '学会', '不在目录里的词语']) {
    assert.equal(pg.dictionary.hasForm(form), local.dictionary.hasForm(form));
    assert.deepEqual(pg.sensesFor(form), local.sensesFor(form));
    assert.deepEqual(pg.search(form, 10), local.search(form, 10));
  }
  for (const term of ['', 'love', 'yīdìng', 'js-000065'])
    assert.deepEqual(pg.search(term, 8), local.search(term, 8));
  assert.equal(pg.dictionary.hasForm('一个'), true);
  assert.deepEqual(pg.sensesFor('一个'), []);
  assert.ok(pg.senseById('clever')); // v1 has a history-only sense with no current spelling
  assert.deepEqual(pg.senseById('clever'), local.senseById('clever'));
  const ids = ['unknown', 'clever', ...pg.sensesFor('学会').map(s => s.senseId)];
  assert.deepEqual(pg.readingsForSenses(ids), local.readingsForSenses(ids));
  for (const role of [worker, web, importer])
    await assert.rejects(role.query('delete from dictionary.forms'), { code: '42501' });
  await admin.query("delete from dictionary.senses where sense_id='clever'");
  await assert.rejects(openHostedRelease(worker), /damaged language release/);
});
