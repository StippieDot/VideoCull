import { test, expect } from '@playwright/test';
import fs from 'fs/promises';
import path from 'path';
import {
  createSessionFixture,
  createUserDataDir,
  launchElectronApp,
  openSeededRecentFolder,
  removeDir,
  seedRecentDirectory,
} from './electronHarness';
import type { ElectronApplication, Locator, Page } from '@playwright/test';

function videoCard(page: Page, fileName: string): Locator {
  return page.locator('.video-card').filter({ hasText: fileName });
}

test('batch delete only removes intended files', async () => {
  const userDataDir = await createUserDataDir();
  const { rootDir, mediaDir } = await createSessionFixture(['alpha.mp4', 'beta.mp4']);
  await seedRecentDirectory(userDataDir, mediaDir);
  const alphaPath = path.join(mediaDir, 'alpha.mp4');
  const betaPath = path.join(mediaDir, 'beta.mp4');
  let app: ElectronApplication | undefined;

  try {
    app = await launchElectronApp(userDataDir);
    const page = await openSeededRecentFolder(app);

    const alphaCard = videoCard(page, 'alpha.mp4');
    await expect(alphaCard).toBeVisible();
    await alphaCard.getByTitle('Delete (D)').click();

    const trashName = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';
    await page.getByRole('button', { name: /Delete 1 videos/ }).click();
    const deleteDialog = page.getByRole('dialog', { name: 'Delete marked videos' });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: new RegExp(`Move 1 to ${trashName}`) }).click();

    await expect(page.getByText(`Moved to ${trashName}`)).toBeVisible();
    await expect(page.getByText('alpha.mp4')).toHaveCount(0);
    await expect(page.getByText('beta.mp4')).toBeVisible();

    await expect(fs.access(alphaPath)).rejects.toThrow();
    await expect(fs.access(betaPath)).resolves.toBeUndefined();
  } finally {
    if (app) {
      await app.close();
    }
    await removeDir(userDataDir);
    await removeDir(rootDir);
  }
});

test('a rescan after a delete, or with F5, follows files changed outside the app without clearing the view', async () => {
  const userDataDir = await createUserDataDir();
  const { rootDir, mediaDir } = await createSessionFixture(['alpha.mp4', 'beta.mp4', 'gamma.mp4', 'delta.mp4']);
  await seedRecentDirectory(userDataDir, mediaDir);
  const settingsPath = path.join(userDataDir, 'settings.json');
  const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
  await fs.writeFile(settingsPath, JSON.stringify({ ...settings, rescanAfterDelete: true }), 'utf8');
  const moveAway = (name: string) => fs.rename(path.join(mediaDir, name), path.join(rootDir, name));
  let app: ElectronApplication | undefined;

  try {
    app = await launchElectronApp(userDataDir);
    const page = await openSeededRecentFolder(app);
    await expect(page.locator('.video-card')).toHaveCount(4);
    // Records whether the grid was ever empty, however briefly.
    await page.evaluate(() => {
      const state = window as unknown as { gridWasEmpty: boolean };
      state.gridWasEmpty = false;
      new MutationObserver(() => {
        if (!document.querySelector('.video-card')) state.gridWasEmpty = true;
      }).observe(document.body, { childList: true, subtree: true });
    });

    await moveAway('beta.mp4');
    await videoCard(page, 'alpha.mp4').getByTitle('Delete (D)').click();
    await page.getByRole('button', { name: /Delete 1 videos/ }).click();
    await page.getByRole('dialog', { name: 'Delete marked videos' }).getByRole('button', { name: /Move 1 to/ }).click();
    await expect(videoCard(page, 'beta.mp4')).toHaveCount(0);
    await expect(page.locator('.video-card')).toHaveCount(2);

    await moveAway('gamma.mp4');
    await fs.rename(path.join(rootDir, 'beta.mp4'), path.join(mediaDir, 'beta.mp4'));
    await page.evaluate(() => window.electronAPI.runCommand('File > Rescan'));
    await expect(videoCard(page, 'gamma.mp4')).toHaveCount(0);
    await expect(videoCard(page, 'beta.mp4')).toBeVisible();
    await expect(videoCard(page, 'delta.mp4')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { gridWasEmpty: boolean }).gridWasEmpty)).toBe(false);
  } finally {
    if (app) await app.close();
    await removeDir(userDataDir);
    await removeDir(rootDir);
  }
});
