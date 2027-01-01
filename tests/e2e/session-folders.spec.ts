import fs from 'fs/promises';
import path from 'path';
import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { createSessionFixture, createUserDataDir, launchElectronApp, removeDir } from './electronHarness';

/** Opens `folders` as one session of two-video folders; every fixture video is the same file under another name. */
async function createFolders(names: Record<string, string[]>) {
  const { rootDir, mediaDir } = await createSessionFixture(Object.values(names).flat());
  const folders: Record<string, string> = {};
  for (const [name, files] of Object.entries(names)) {
    folders[name] = path.join(rootDir, name);
    await fs.mkdir(folders[name]);
    for (const file of files) await fs.rename(path.join(mediaDir, file), path.join(folders[name], file));
  }
  return { rootDir, folders };
}

async function launchWithSession(userDataDir: string, folders: string[], fileName: string) {
  const settingsPath = path.join(userDataDir, 'settings.json');
  const saved = JSON.parse(await fs.readFile(settingsPath, 'utf8').catch(() => '{}'));
  const { version } = require('../../package.json') as { version: string };
  const session = { folders, includeSubfolders: true };
  await fs.writeFile(settingsPath, JSON.stringify({
    ...saved, autoUpdates: false, lastSeenVersion: version, language: 'en', reopenLastSession: true, lastSession: session,
  }));
  const app = await launchElectronApp(userDataDir);
  const page = await app.firstWindow();
  await expect(page.getByText(fileName)).toBeVisible();
  return { app, page };
}

async function findDuplicates(page: Page) {
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: /^Duplicates/ }).click();
  await page.locator('aside').getByRole('button', { name: 'Find Duplicates' }).click();
  const queueDialog = page.getByRole('dialog', { name: 'Queue action?' });
  const notice = page.getByText(/^(Duplicates found|No duplicates found|Duplicate detection failed)$/);
  await expect(notice.or(queueDialog).first()).toBeVisible();
  if (await queueDialog.isVisible()) await queueDialog.getByRole('button', { name: 'Queue after' }).click();
  await expect(notice.first()).toHaveText('Duplicates found');
}

const row = (page: Page, fileName: string) => page.locator('.duplicate-row').filter({ hasText: fileName });

test('duplicates are still found in the other folders after one folder is removed from the session', async () => {
  const userDataDir = await createUserDataDir();
  const { rootDir, folders } = await createFolders({ first: ['alpha.mp4', 'beta.mp4'], second: ['gamma.mp4', 'delta.mp4'] });
  let app: ElectronApplication | undefined;
  try {
    const opened = await launchWithSession(userDataDir, Object.values(folders), 'gamma.mp4');
    app = opened.app;
    const { page } = opened;
    await expect(page.getByText('alpha.mp4')).toBeVisible();
    // Wait for the folder check and thumbnails, or the removal takes the slower route through a rescan.
    await page.waitForTimeout(4000);
    await app.evaluate(({ BrowserWindow }, folder) => {
      BrowserWindow.getAllWindows()[0].webContents.send('menu-action', `remove-folder:${folder}`);
    }, folders.first);
    await expect(page.getByText('alpha.mp4')).toHaveCount(0);

    await findDuplicates(page);
    await expect(row(page, 'gamma.mp4')).toBeVisible();
    await expect(row(page, 'delta.mp4')).toBeVisible();
    await expect(row(page, 'alpha.mp4')).toHaveCount(0);
  } finally {
    await app?.close();
    await removeDir(userDataDir);
    await removeDir(rootDir);
  }
});

test('a video removed outside the app is skipped and reported instead of failing the duplicate search', async () => {
  const userDataDir = await createUserDataDir();
  const { rootDir, folders } = await createFolders({ clips: ['alpha.mp4', 'beta.mp4', 'gamma.mp4'] });
  let app: ElectronApplication | undefined;
  try {
    const opened = await launchWithSession(userDataDir, [folders.clips], 'gamma.mp4');
    app = opened.app;
    const { page } = opened;
    await page.waitForTimeout(3000);
    await fs.rm(path.join(folders.clips, 'gamma.mp4'));

    await findDuplicates(page);
    await expect(page.getByText('1 video could not be read and was skipped.')).toBeVisible();
    await expect(row(page, 'alpha.mp4')).toBeVisible();
    await expect(row(page, 'beta.mp4')).toBeVisible();
    await expect(row(page, 'gamma.mp4')).toHaveCount(0);
  } finally {
    await app?.close();
    await removeDir(userDataDir);
    await removeDir(rootDir);
  }
});

test('moving the cache leaves an unavailable folder alone and moves its decisions when it is opened again', async () => {
  const userDataDir = await createUserDataDir();
  const { rootDir, folders } = await createFolders({ here: ['alpha.mp4'], drive: ['gamma.mp4'] });
  const unplugged = path.join(rootDir, 'unplugged');
  const keepStat = (page: Page) => page.locator('button[title="Show keep videos"]');
  let app: ElectronApplication | undefined;
  try {
    let opened = await launchWithSession(userDataDir, Object.values(folders), 'gamma.mp4');
    app = opened.app;
    await opened.page.getByText('gamma.mp4').click();
    await opened.page.locator('.review-actions').getByRole('button', { name: 'Keep' }).click();
    await opened.page.keyboard.press('Escape');
    await expect(keepStat(opened.page)).toContainText('1');
    await opened.page.waitForTimeout(3000);

    await fs.rename(folders.drive, unplugged);
    // The migration asks in a native dialog, which Playwright cannot click; 0 is Migrate.
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never; });
    const result = await opened.page.evaluate(async () => {
      const settings = await window.electronAPI.getConfig();
      return window.electronAPI.migrateCacheSettings(settings as never, { ...settings, cacheLocation: 'distributed' } as never, []);
    });
    expect(result).toEqual({ status: 'migrated', migrated: 1, deferred: 1, errors: [] });
    expect(await fs.readdir(rootDir)).not.toContain('drive');
    expect(await fs.readdir(path.join(folders.here, '.videocull'))).toContain('cache.db');

    await app.close();
    app = undefined;
    await fs.rename(unplugged, folders.drive);
    opened = await launchWithSession(userDataDir, [folders.drive], 'gamma.mp4');
    app = opened.app;
    await expect(keepStat(opened.page)).toContainText('1');
    expect(await fs.readdir(path.join(folders.drive, '.videocull'))).toContain('cache.db');
  } finally {
    await app?.close();
    await removeDir(userDataDir);
    await removeDir(rootDir);
  }
});
