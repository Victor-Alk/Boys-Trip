/**
 * The quick Vote page ("Save & next") and the live leaderboard on Group results.
 * Runs against the in-browser demo backend (the same Apps Script code, emulated).
 */
import { expect, test } from '@playwright/test';
import { answerAll, seedDemoBackend, signIn, useSeededDemo } from './qa-helpers';

const six = { q1: 6, q2: 6, q3: 6, q4: 6, q5: 6 };

test('without blind voting, a vote saved with “Save & next” shows on the leaderboard at once', async ({ page }) => {
  test.setTimeout(120_000);
  await useSeededDemo(page, seedDemoBackend({ properties: { BLIND_VOTING_ENABLED: 'false' }, votes: [{ pid: 'gaetan', destinationId: 'D08', answers: six }] }));
  await page.goto('#/vote/D08');
  await signIn(page, 'paco');

  await expect(page.getByText(/^D08 · Tunisia/)).toBeVisible();
  await expect(page.getByText(/Already voted: Gaetan/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Answer all five \(0\/5\)/ })).toBeDisabled();

  await answerAll(page, [8, 8, 8, 8, 8]);
  await page.getByRole('button', { name: /Save & next/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /✓ Saved/ })).toContainText('Tunisia');
  await expect(page.getByRole('status').filter({ hasText: /✓ Saved/ })).toContainText('8.00');
  await expect(page).toHaveURL(/#\/vote\/D\d{2}$/);
  expect(page.url()).not.toMatch(/D08$/);
  await expect(page.locator('p', { hasText: /of \d+ voted/ }).first()).toContainText(/^1 of \d+ voted/);

  await page.goto('#/group-results');
  const row = page.locator('li[data-id="D08"]');
  await expect(row).toContainText('7.00'); // mean of Paco 8 and Gaetan 6
  await expect(row).toContainText('2/4 voted');
  await expect(row).toContainText('Gaetan 6.0');
  await expect(row).toContainText('Paco 8.0');
});

test('with blind voting (default), the leaderboard shows only your own score until all four have voted', async ({ page }) => {
  test.setTimeout(120_000);
  await useSeededDemo(page, seedDemoBackend({ votes: [{ pid: 'gaetan', destinationId: 'D08', answers: six }] }));
  await page.goto('#/vote/D08');
  await signIn(page, 'paco');
  await expect(page.getByText(/Scores appear when all four have voted/)).toBeVisible();
  await expect(page.getByText(/Already voted: Gaetan/)).toHaveCount(0);

  await answerAll(page, [8, 8, 8, 8, 8]);
  await page.getByRole('button', { name: /Save & next/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /✓ Saved/ })).toContainText('Tunisia');

  await page.goto('#/group-results');
  const row = page.locator('li[data-id="D08"]');
  await expect(row).toContainText('2/4 voted · hidden');
  await expect(row).toContainText('Paco 8.0');
  await expect(row).not.toContainText('6.0'); // Gaetan's hidden score never reaches the page
});
