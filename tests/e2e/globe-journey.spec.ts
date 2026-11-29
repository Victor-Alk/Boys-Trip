/**
 * The selected destination's journey on the main globe: numbered stops, and a card with the place's
 * description and photographs when a stop is clicked.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const dir = join(process.cwd(), 'data/destinations');
const stopsOf = (id: string) =>
  (JSON.parse(readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith(`${id}-`))!), 'utf8')) as { route: { stops: { id: string; name: string; imageIds: string[] }[] } }).route.stops;
const stops = stopsOf('D07');
// The first stop (after the arrival) that has photographs and a stop after it.
const i = stops.findIndex((s, k) => k > 0 && s.imageIds.length > 0 && k < stops.length - 1);

test('clicking a destination draws its journey; a stop opens a card with its description and photos', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('#/explore/D07');
  // The globe (software WebGL in CI) can take a while to place its markers.
  await expect(page.locator('.ge-marker').first()).toBeAttached({ timeout: 60_000 });
  await expect(page.locator('.ge-gstop')).toHaveCount(stops.length, { timeout: 30_000 });
  await expect(page.locator('.ge-marker[data-id="D07"]')).toHaveClass(/has-route/);
  await expect(page.locator('#globe-legend')).toContainText('Journey · Jordan');

  // Hovering another marker previews its whole route (plain dots, not clickable); leaving it clears the preview.
  const egypt = page.locator('.ge-marker[data-id="D09"]');
  await egypt.dispatchEvent('pointerenter');
  await expect(page.locator('.ge-gstop.is-preview')).toHaveCount(stopsOf('D09').length, { timeout: 15_000 });
  await expect(page.getByRole('tooltip')).toContainText('Egypt');
  await egypt.dispatchEvent('pointerleave');
  await expect(page.locator('.ge-gstop.is-preview')).toHaveCount(0);
  await expect(page.locator('.ge-gstop')).toHaveCount(stops.length);

  // The globe keeps turning to frame the route, so click through the DOM rather than at a screen position.
  expect(i).toBeGreaterThan(0);
  await page.locator(`.ge-gstop[data-stop="${stops[i].id}"]`).dispatchEvent('click');
  const card = page.getByRole('region', { name: new RegExp(`^Stop ${i + 1} of ${stops.length}:`) });
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading', { name: stops[i].name })).toBeVisible();
  await expect(card.locator('img').first()).toBeVisible();
  await expect(page.locator(`.ge-gstop[data-stop="${stops[i].id}"]`)).toHaveClass(/is-active/);

  await card.getByRole('button', { name: /^Next stop/ }).click();
  const next = page.getByRole('region', { name: new RegExp(`^Stop ${i + 2} of ${stops.length}:`) });
  await expect(next.getByRole('heading', { name: stops[i + 1].name })).toBeVisible();

  await next.getByRole('button', { name: 'Day-by-day journey →' }).click();
  await expect(page).toHaveURL(/#\/explore\/D07\/2$/);
  await expect(page.getByRole('region', { name: /^Stop \d+ of/ })).toHaveCount(0);

  // Another destination replaces the journey.
  await page.locator('.ge-marker[data-id="D08"]').dispatchEvent('click');
  await expect(page.locator('.ge-marker[data-id="D08"]')).toHaveClass(/has-route/, { timeout: 30_000 });
  await expect(page.locator('#globe-legend')).toContainText('Journey · Tunisia');
});
