import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeEach, describe, expect, test, vi } from 'vitest';

let exposedName = null;
let exposedApi = null;
let invoke;
let send;
let on;
let removeListener;
let getPathForFile;

function loadPreload() {
  const preloadPath = path.resolve(process.cwd(), 'electron', 'preload.js');
  const source = fs.readFileSync(preloadPath, 'utf8');
  const fakeElectron = {
    contextBridge: {
      exposeInMainWorld: vi.fn((name, api) => {
        exposedName = name;
        exposedApi = api;
      }),
    },
    ipcRenderer: {
      invoke,
      send,
      on,
      removeListener,
    },
    webUtils: {
      getPathForFile,
    },
  };

  vm.runInNewContext(source, {
    process: {
      argv: ['electron', '.', '--video-cull-theme=light'],
    },
    require: (name) => {
      if (name === 'electron') return fakeElectron;
      throw new Error(`Unexpected module request: ${name}`);
    },
  });
}

describe('preload electronAPI bridge', () => {
  beforeEach(() => {
    exposedName = null;
    exposedApi = null;
    invoke = vi.fn();
    send = vi.fn();
    on = vi.fn();
    removeListener = vi.fn();
    getPathForFile = vi.fn((file) => file?.path ?? null);
    loadPreload();
  });

  test('exposes the electronAPI contract on the main world', () => {
    expect(exposedName).toBe('electronAPI');
    expect(exposedApi).toBeTruthy();
    expect(exposedApi.initialTheme).toBe('light');
    expect(exposedApi.selectDirectory).toBeTypeOf('function');
    expect(exposedApi.saveConfig).toBeTypeOf('function');
    expect(exposedApi.exportReport).toBeTypeOf('function');
    expect(exposedApi.onUpdateStatus).toBeTypeOf('function');
    expect(exposedApi.scheduleUpdateOnExit).toBeTypeOf('function');
    expect(exposedApi.deferUpdate).toBeTypeOf('function');
    expect(exposedApi.getDistributionInfo).toBeTypeOf('function');
    expect(exposedApi.getCacheLocationInfo).toBeTypeOf('function');
    expect(exposedApi.getLegacyInstallStatus).toBeTypeOf('function');
    expect(exposedApi.startFileDrag).toBeTypeOf('function');
  });

  test('forwards invoke and send actions to the expected IPC channels', async () => {
    await exposedApi.selectDirectory();
    await exposedApi.openVideo('D:\\Media\\clip.mp4');
    await exposedApi.exportReport([{ id: 'a' }], ['D:\\Media']);
    await exposedApi.confirmThumbnailRebuild(6, 9, 12);
    await exposedApi.scheduleUpdateOnExit();
    await exposedApi.deferUpdate();
    await exposedApi.getCacheLocationInfo();
    await exposedApi.openCacheFolder('C:\\Cache');
    await exposedApi.copyCachePath('C:\\Cache');
    exposedApi.setMenuState({ hasSession: true });
    exposedApi.startFileDrag({ filePaths: ['D:\\Media\\clip.mp4'], thumbnailPath: null });
    exposedApi.getPathForFile({ path: 'D:\\Media\\clip.mp4' });

    expect(invoke).toHaveBeenNthCalledWith(1, 'select-directory');
    expect(invoke).toHaveBeenNthCalledWith(2, 'open-video', 'D:\\Media\\clip.mp4');
    expect(invoke).toHaveBeenNthCalledWith(3, 'export-report', [{ id: 'a' }], ['D:\\Media']);
    expect(invoke).toHaveBeenNthCalledWith(4, 'confirm-thumbnail-rebuild', 6, 9, 12);
    expect(invoke).toHaveBeenNthCalledWith(5, 'schedule-update-on-exit');
    expect(invoke).toHaveBeenNthCalledWith(6, 'defer-update');
    expect(invoke).toHaveBeenNthCalledWith(7, 'get-cache-location-info');
    expect(invoke).toHaveBeenNthCalledWith(8, 'open-cache-folder', 'C:\\Cache');
    expect(invoke).toHaveBeenNthCalledWith(9, 'copy-cache-path', 'C:\\Cache');
    expect(send).toHaveBeenCalledWith('set-menu-state', { hasSession: true });
    expect(send).toHaveBeenCalledWith('start-file-drag', { filePaths: ['D:\\Media\\clip.mp4'], thumbnailPath: null });
    expect(getPathForFile).toHaveBeenCalledWith({ path: 'D:\\Media\\clip.mp4' });
  });

  test('answers a flush request with the number of changes the renderer could not save', async () => {
    const flush = vi.fn().mockResolvedValue(2);
    exposedApi.onFlushPendingSaves(flush);

    expect(on).toHaveBeenCalledWith('flush-pending-saves', expect.any(Function));
    await on.mock.calls[0][1]({});

    expect(flush).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('pending-saves-flushed', 2);
  });

  test('subscribes to update events and unsubscribes the same handler', () => {
    const callback = vi.fn();
    const unsubscribe = exposedApi.onUpdateStatus(callback);

    expect(on).toHaveBeenCalledWith('update-status', expect.any(Function));

    const handler = on.mock.calls[0][1];
    handler({}, { status: 'ready', version: '2.2.0' });
    expect(callback).toHaveBeenCalledWith({ status: 'ready', version: '2.2.0' });

    unsubscribe();
    expect(removeListener).toHaveBeenCalledWith('update-status', handler);
  });
});
