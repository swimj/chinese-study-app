import test from 'node:test';
import { expect } from '@playwright/test';
import { journal } from './setup/journal.mjs';
import { encounter, first, lesson, word } from './setup/lesson.mjs';

test('open a Home reply, follow up in Tutor and find the saved note in the Scrapbook list', async t => {
  const question = 'What does 松口气 mean?';
  const reply = 'It means to breathe a sigh of relief.';
  const note = { kind: 'note', title: '松口气', detail: 'Something difficult is finally over.' };
  const confirmation = 'I saved the note about relief.';
  const app = await journal(t, { tutor: ({ message }) => message === question
    ? { reply, action: null } : { reply: confirmation, action: note } });
  const page = await app.openPage();
  await page.locator('#stash-question').click();
  const field = page.locator('#word-text');
  await field.fill(question);
  await field.press('Enter');
  const preview = page.locator('#tutor-preview');
  await expect(preview).toContainText(reply);
  await preview.click();
  const selected = page.locator('#tutor-history .selected-exchange');
  await expect(selected).toContainText(reply);
  await selected.getByRole('button', { name: 'Follow up' }).click();
  const draft = page.locator('#tutor-draft');
  await draft.fill('Save a note about when to use it.');
  await draft.press('Enter');
  await expect(page.locator('#tutor-history')).toContainText(confirmation);
  await page.locator('#tutor-back').click();
  await page.goto(new URL('#saved', page.url()).href);
  await page.reload();
  const list = page.locator('#saved-items');
  await expect(list).toContainText(note.title);
  await expect(list).toContainText(note.detail);
});

test('bring a word from Home to a lesson, resume a draft, answer and wrap up', async t => {
  const app = await journal(t, lesson());
  const home = await app.openPage();
  await home.locator('#stash-word').click();
  await home.locator('#word-text').fill(word.title);
  await home.locator('#stash-context').click();
  await home.locator('#word-context').fill(encounter);
  await home.locator('#capture-submit').click();
  await expect(home.locator('#tutor-preview')).toContainText('attention wandered');
  await home.close();
  await app.restart();
  await app.prepared();

  const page = await app.openPage();
  await page.locator('#wall-practice').click();
  const intro = page.getByRole('region', { name: 'Introduction' });
  const advance = intro.getByRole('button', { name: 'Continue' });
  await advance.click();
  await expect(intro.locator('.beat-chinese')).toContainText(encounter);
  await advance.click();
  await expect(intro.locator('.beat-translation')).toBeVisible();
  await advance.click();
  const practice = page.locator('#practice-body');
  await expect(practice.locator('.prompt')).toContainText(first.prompt);
  const answer = practice.getByRole('textbox', { name: 'Your answer' });
  await answer.fill('分');
  await page.reload();
  await expect(answer).toHaveValue('分');
  await answer.fill(word.title);
  await answer.press('Enter');
  await expect(practice.locator('.feedback')).toContainText('Correct');
  await page.locator('#wrap-practice').click();
  await expect(practice.getByRole('button', { name: /Practice again/ })).toBeVisible();
});
