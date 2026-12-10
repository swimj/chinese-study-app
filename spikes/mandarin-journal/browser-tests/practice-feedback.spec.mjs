import { expect, test } from '@playwright/test';

for (const oneCorrectLeft of [true, false]) {
  test(oneCorrectLeft ? 'one remaining word retry is visible and described on Continue' : 'a finished word has no remaining-retry cue', async ({ page, request }) => {
    const state = await (await request.get('/api/state')).json();
    state.settings.timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    const card = { id: 'word-retry', kind: 'recall', prompt: '今天事情多，很容易＿＿。' };
    state.practice = { mode: 'Daily mix', card };
    await page.route('**/api/state', route => route.fulfill({ json: state }));
    await page.route('**/api/action', route => {
      const { id, answer, type, cardId } = route.request().postDataJSON();
      expect({ answer, type, cardId }).toEqual({ answer: '分心', type: 'answer', cardId: card.id });
      const result = { correct: true, feedback: '分心' };
      const attempt = { id, answer, card: { ...card, answer }, result };
      const skipItems = oneCorrectLeft ? [{ form: answer, attemptId: 'original-miss' }] : [];
      return route.fulfill({ json: { revision: state.practiceRevision + 1, notice: '', observations: [], attempts: [attempt],
        practice: { ...state.practice, skipItems, result: { ...result, ...(oneCorrectLeft && { oneCorrectLeft }) } } } });
    });

    await page.goto('/#practice');
    const field = page.getByRole('textbox', { name: 'Your answer' });
    await field.fill('分心');
    await field.press('Enter');
    const feedback = page.locator('#practice-body .feedback');
    await expect(feedback.locator('strong')).toHaveText('Correct');
    await expect(feedback.locator('.result')).toContainText('分心');
    await expect(feedback).not.toContainText('One more correct answer closes this word.');
    const next = feedback.getByRole('button', { name: /Continue/ });
    await expect(next).toBeFocused();
    const label = '1 more correct answer to finish this word';
    if (oneCorrectLeft) {
      const cue = feedback.getByRole('img', { name: label });
      await expect(cue).toBeVisible();
      await expect(cue).toHaveText('');
      await expect(next).toHaveAccessibleDescription(label);
    } else {
      await expect(feedback.getByRole('img', { name: label })).toHaveCount(0);
      await expect(next).toHaveAccessibleDescription('');
    }
  });
}
