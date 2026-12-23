import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { createSessionFixture, createUserDataDir, launchElectronApp, openSeededRecentFolder, removeDir, seedRecentDirectory } from './electronHarness';

test('tags videos in Review and the grid, and keeps tags and their order after a restart', async ({}, testInfo) => {
  const userDataDir = await createUserDataDir();
  const { rootDir, mediaDir } = await createSessionFixture(['alpha.mp4', 'beta.mp4', 'gamma.mp4']);
  await seedRecentDirectory(userDataDir, mediaDir);
  let app: ElectronApplication | undefined;

  try {
    app = await launchElectronApp(userDataDir);
    let page = await openSeededRecentFolder(app);
    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    const sidebar = page.getByRole('region', { name: 'Tags' });

    // Create from the sidebar, before any tag exists.
    await sidebar.getByRole('button', { name: 'Create your first tag' }).click();
    await page.getByLabel('Name of the new tag').fill('Holiday');
    await page.keyboard.press('Enter');
    await sidebar.getByRole('button', { name: 'Create a tag' }).click();
    await page.getByLabel('Name of the new tag').fill('Family');
    await page.keyboard.press('Enter');
    await expect(sidebar.getByRole('button', { name: /Family/ })).toBeVisible();

    // On a card.
    const alpha = page.locator('.video-card', { hasText: 'alpha.mp4' });
    await alpha.hover();
    await alpha.getByRole('button', { name: 'Add tag' }).click();
    await page.getByRole('combobox', { name: 'Find or create a tag' }).fill('hol');
    await shot('card-picker');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(alpha.locator('.card-tag', { hasText: 'Holiday' })).toBeVisible();

    // The context menu's submenu.
    const beta = page.locator('.video-card', { hasText: 'beta.mp4' });
    await beta.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Tags' }).hover();
    await page.getByRole('menuitemcheckbox', { name: 'Family' }).click();
    await expect(beta.locator('.card-tag', { hasText: 'Family' })).toBeVisible();

    // A selection.
    await alpha.locator('.card-filename').click({ modifiers: ['Shift'] });
    await beta.locator('.card-filename').click({ modifiers: ['Shift'] });
    const batchBar = page.locator('.grid-batch-bar');
    await expect(batchBar.getByRole('button', { name: /Holiday/ })).toHaveAttribute('aria-pressed', 'mixed');
    await shot('selection');
    await batchBar.getByRole('button', { name: 'Clear' }).click();

    // Untagged.
    await sidebar.getByRole('button', { name: /Untagged/ }).click();
    await expect(page.locator('.video-card')).toHaveCount(1);
    await sidebar.getByRole('button', { name: /Untagged/ }).click();

    // Review: a click, a key, and while playing. Letter shortcuts still work after a click on the bar.
    await alpha.locator('.card-filename').click();
    const bar = page.locator('.review-tag-bar');
    await expect(bar.getByRole('button', { name: /Holiday/ })).toHaveAttribute('aria-pressed', 'true');
    await bar.getByRole('button', { name: /Family/ }).click();
    await expect(bar.getByRole('button', { name: /Family/ })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Shift+Digit1');
    await expect(bar.getByRole('button', { name: /Holiday/ })).toHaveAttribute('aria-pressed', 'false');
    await shot('review');
    await page.keyboard.press('t');
    await expect(page.getByRole('combobox', { name: 'Find or create a tag' })).toBeFocused();
    await shot('review-picker');
    await page.keyboard.press('Escape');
    await expect(page.locator('.review-filename')).toHaveText('alpha.mp4');

    await page.locator('.review-actions').getByRole('button', { name: 'Play' }).click();
    await expect(page.locator('.review-mode.review-playing')).toBeVisible();
    await expect(bar).toBeInViewport({ ratio: 1 });
    const [barBox, actionsBox] = [(await bar.boundingBox())!, (await page.locator('.review-btn-keep').boundingBox())!];
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(actionsBox.y);
    await shot('review-playing');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Manager: put Family first with the keyboard; a simulated drag sometimes does not start.
    await sidebar.getByRole('button', { name: 'Manage tags' }).click();
    const manager = page.getByRole('dialog', { name: 'Manage tags' });
    await manager.getByRole('button', { name: /^Move Family/ }).press('ArrowUp');
    await expect(manager.locator('.tag-manager-row').first().getByRole('textbox', { name: 'Name of Family' })).toHaveValue('Family');
    await shot('manager');
    await page.keyboard.press('Escape');

    await app.close();
    app = await launchElectronApp(userDataDir);
    page = await openSeededRecentFolder(app);
    await expect(page.locator('.video-card', { hasText: 'alpha.mp4' }).locator('.card-tag', { hasText: 'Family' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Tags' }).locator('.pill').first()).toContainText('Family');
  } finally {
    if (app) await app.close();
    await removeDir(userDataDir);
    await removeDir(rootDir);
  }
});
