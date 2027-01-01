// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SettingsModal from '../../../src/components/SettingsModal';
import { ALL_SHORTCUTS } from '../../../src/keybinds';
import useStore from '../../../src/store';
import { makeVideo } from '../../helpers/videoFactory';
import type { UpdateInfo } from '../../../src/types';

type ElectronApiMock = {
  openExternalUrl: ReturnType<typeof vi.fn>;
  openLegalFile: ReturnType<typeof vi.fn>;
  getAppVersion: ReturnType<typeof vi.fn>;
  getAutoConcurrency: ReturnType<typeof vi.fn>;
  onUpdateStatus: ReturnType<typeof vi.fn>;
  migrateCacheSettings: ReturnType<typeof vi.fn>;
  confirmThumbnailRebuild: ReturnType<typeof vi.fn>;
  saveConfig: ReturnType<typeof vi.fn>;
  validateCacheLocation: ReturnType<typeof vi.fn>;
  selectDirectory: ReturnType<typeof vi.fn>;
  confirmDistributedMode: ReturnType<typeof vi.fn>;
  chooseReportScope: ReturnType<typeof vi.fn>;
  exportReport: ReturnType<typeof vi.fn>;
  checkForUpdates: ReturnType<typeof vi.fn>;
  installUpdate: ReturnType<typeof vi.fn>;
  scheduleUpdateOnExit: ReturnType<typeof vi.fn>;
  deferUpdate: ReturnType<typeof vi.fn>;
  getDistributionInfo: ReturnType<typeof vi.fn>;
  getCacheLocationInfo: ReturnType<typeof vi.fn>;
  openCacheFolder: ReturnType<typeof vi.fn>;
  copyCachePath: ReturnType<typeof vi.fn>;
  getLegacyInstallStatus: ReturnType<typeof vi.fn>;
  uninstallLegacyInstall: ReturnType<typeof vi.fn>;
  emitUpdateStatus: (info: UpdateInfo) => void;
};

function installElectronApiMock(): ElectronApiMock {
  let updateStatusHandler: ((info: UpdateInfo) => void) | null = null;
  const electronAPI = {
    openExternalUrl: vi.fn().mockResolvedValue(true),
    openLegalFile: vi.fn().mockResolvedValue(true),
    getAppVersion: vi.fn().mockResolvedValue('2.0.0-test'),
    getAutoConcurrency: vi.fn().mockResolvedValue(4),
    onUpdateStatus: vi.fn((callback: (info: UpdateInfo) => void) => {
      updateStatusHandler = callback;
      return () => {
        if (updateStatusHandler === callback) updateStatusHandler = null;
      };
    }),
    migrateCacheSettings: vi.fn().mockResolvedValue({ status: 'error', migrated: 0, errors: ['Cannot write to target cache root'] }),
    confirmThumbnailRebuild: vi.fn().mockResolvedValue(true),
    saveConfig: vi.fn().mockResolvedValue(true),
    validateCacheLocation: vi.fn().mockResolvedValue({ ok: true }),
    selectDirectory: vi.fn().mockResolvedValue(null),
    confirmDistributedMode: vi.fn().mockResolvedValue(true),
    chooseReportScope: vi.fn().mockResolvedValue(null),
    exportReport: vi.fn().mockResolvedValue('cancelled'),
    checkForUpdates: vi.fn().mockResolvedValue({ ok: true, status: 'idle' }),
    installUpdate: vi.fn().mockResolvedValue(true),
    scheduleUpdateOnExit: vi.fn().mockResolvedValue(true),
    deferUpdate: vi.fn().mockResolvedValue(true),
    getDistributionInfo: vi.fn().mockResolvedValue({ channel: 'direct' }),
    getCacheLocationInfo: vi.fn().mockResolvedValue({
      mode: 'centralised',
      locations: [{ label: 'Central cache', path: 'C:\\Profile\\video-cache', ownership: 'profile', available: true, disposableOnReset: false }],
    }),
    openCacheFolder: vi.fn().mockResolvedValue(true),
    copyCachePath: vi.fn().mockResolvedValue(true),
    getLegacyInstallStatus: vi.fn().mockResolvedValue({ installed: false, eligible: false }),
    uninstallLegacyInstall: vi.fn().mockResolvedValue(true),
    emitUpdateStatus(info: UpdateInfo) {
      act(() => {
        updateStatusHandler?.(info);
      });
    },
  };
  Object.assign(window, { electronAPI });
  return electronAPI;
}

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('SettingsModal integration behavior', () => {
  let electronAPI: ElectronApiMock;

  beforeEach(() => {
    Object.defineProperty(globalThis, '__APP_VERSION__', {
      value: '2.0.0-test',
      configurable: true,
      writable: true,
    });
    electronAPI = installElectronApiMock();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
    useStore.setState({
      isSettingsModalOpen: true,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('keeps the modal open and shows the migration error when cache relocation fails', async () => {
    render(<SettingsModal initialTab="library" />);

    const [cacheStorageSelect] = screen.getAllByRole('combobox');
    await userEvent.selectOptions(cacheStorageSelect, 'per-drive');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.migrateCacheSettings).toHaveBeenCalled();
    });

    expect(await screen.findByText('Cannot write to target cache root')).toBeTruthy();
    expect(useStore.getState().isSettingsModalOpen).toBe(true);
  });

  test('does not save settings when an older migration reports partial success', async () => {
    electronAPI.migrateCacheSettings.mockResolvedValue({
      status: 'partial',
      migrated: 1,
      errors: ['E:\\Clips: copy failed'],
    });
    const originalCacheLocation = useStore.getState().settings.cacheLocation;
    render(<SettingsModal initialTab="library" />);

    const [cacheStorageSelect] = screen.getAllByRole('combobox');
    await userEvent.selectOptions(cacheStorageSelect, 'per-drive');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    expect(await screen.findByText(/Cache migration partially completed/)).toBeTruthy();
    expect(electronAPI.saveConfig).not.toHaveBeenCalled();
    expect(useStore.getState().settings.cacheLocation).toBe(originalCacheLocation);
    expect(useStore.getState().isSettingsModalOpen).toBe(true);
  });

  test('a cache move that left unavailable folders alone is saved and says so', async () => {
    electronAPI.migrateCacheSettings.mockResolvedValue({ status: 'migrated', migrated: 2, deferred: 1, errors: [] });
    render(<SettingsModal initialTab="library" />);

    const [cacheStorageSelect] = screen.getAllByRole('combobox');
    await userEvent.selectOptions(cacheStorageSelect, 'per-drive');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => expect(useStore.getState().isSettingsModalOpen).toBe(false));
    expect(useStore.getState().settings.cacheLocation).toBe('per-drive');
    expect(useStore.getState().toasts.find((toast) => toast.title === 'Cache migrated')).toMatchObject({
      kind: 'warning',
      detail: '2 cache folders moved. 1 folder is not available now. Its cache moves when you open the folder again.',
    });
  });

  test('saves update-setting changes through the store and closes the modal', async () => {
    render(<SettingsModal initialTab="updates" />);

    const autoUpdateToggle = screen.getByRole('checkbox', { name: /automatically check for updates on startup/i });
    expect(autoUpdateToggle).toBeTruthy();

    await userEvent.click(autoUpdateToggle);
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.saveConfig).toHaveBeenCalled();
    });

    expect(useStore.getState().settings.autoUpdates).toBe(false);
    expect(useStore.getState().isSettingsModalOpen).toBe(false);
  });

  test('shows an export failure message when report export fails', async () => {
    const filteredVideo = makeVideo('filtered');
    useStore.setState({
      videos: [filteredVideo, makeVideo('other')],
      filteredVideos: [filteredVideo],
      stats: { total: 2, pending: 2, skipped: 0, keep: 0, delete: 0, totalSize: 200, deleteSize: 0 },
      isScanning: false,
    });
    electronAPI.chooseReportScope.mockResolvedValue('filtered');
    electronAPI.exportReport.mockResolvedValue('error');

    render(<SettingsModal initialTab="general" />);

    await userEvent.click(screen.getByRole('button', { name: /export report/i }));

    await waitFor(() => {
      expect(electronAPI.chooseReportScope).toHaveBeenCalled();
      expect(electronAPI.exportReport).toHaveBeenCalledWith([filteredVideo], ['D:\\Media']);
    });

    expect(await screen.findByText('Export failed.')).toBeTruthy();
  });

  test('saves the persistent Review playback-controls preference', async () => {
    render(<SettingsModal initialTab="view" />);

    expect(screen.getByRole('heading', { name: /grid defaults/i })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /review mode/i })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /optional features/i })).toBeTruthy();

    const controlsToggle = screen.getByRole('checkbox', { name: /keep playback controls visible in review/i });
    expect((controlsToggle as HTMLInputElement).checked).toBe(false);

    await userEvent.click(controlsToggle);
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.saveConfig).toHaveBeenCalled();
    });
    expect(useStore.getState().settings.keepReviewControlsVisible).toBe(true);
  });

  test('saves opening videos in the external player, which is off by default', async () => {
    render(<SettingsModal initialTab="view" />);

    const toggle = screen.getByRole('checkbox', { name: /always open videos in external player/i }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => expect(electronAPI.saveConfig).toHaveBeenCalled());
    expect(useStore.getState().settings.alwaysPlayExternally).toBe(true);
  });

  test('saves the skip length', async () => {
    render(<SettingsModal initialTab="view" />);

    const skipLength = screen.getByRole('combobox', { name: /skip length/i }) as HTMLSelectElement;
    expect(skipLength.value).toBe('5');
    expect([...skipLength.options].map((option) => option.value)).toEqual(['2', '5', '10', '15', '30']);

    await userEvent.selectOptions(skipLength, '15');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => expect(electronAPI.saveConfig).toHaveBeenCalled());
    expect(useStore.getState().settings.seekStepSecs).toBe(15);
  });

  test('saves wheel scrubbing toggle and sensitivity, and disables sensitivity when turned off', async () => {
    render(<SettingsModal initialTab="view" />);

    const wheelToggle = screen.getByRole('checkbox', { name: /scrub video with mouse wheel/i }) as HTMLInputElement;
    const sensitivitySlider = screen.getByRole('slider', { name: /wheel scrubbing sensitivity/i }) as HTMLInputElement;

    expect(wheelToggle.checked).toBe(true);
    expect(sensitivitySlider.value).toBe('1');
    expect(sensitivitySlider.disabled).toBe(false);
    expect(screen.getByText('1.00x')).toBeTruthy();

    fireEvent.change(sensitivitySlider, { target: { value: '2.5' } });
    expect(screen.getByText('2.50x')).toBeTruthy();

    const reverseToggle = screen.getByRole('checkbox', { name: /reverse wheel scrubbing direction/i }) as HTMLInputElement;
    expect(reverseToggle.checked).toBe(false);
    await userEvent.click(reverseToggle);

    await userEvent.click(wheelToggle);
    expect(reverseToggle.disabled).toBe(true);
    expect(wheelToggle.checked).toBe(false);
    expect(sensitivitySlider.disabled).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => expect(electronAPI.saveConfig).toHaveBeenCalled());
    expect(useStore.getState().settings.wheelSeek).toBe(false);
    expect(useStore.getState().settings.wheelSeekSensitivity).toBe(2.5);
    expect(useStore.getState().settings.wheelSeekReversed).toBe(true);
  });

  test('warns when Codec is ranked below bitrate, and one click moves it above them', async () => {
    render(<SettingsModal initialTab="duplicates" />);

    // Collapsed by default: neither the list nor the warning shows until it is opened.
    expect(screen.queryByText(/so codec rarely decides/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /move codec above them/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /codec preference/i }));
    expect(screen.getByText(/so codec rarely decides/i)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /move codec above them/i }));

    expect(screen.queryByText(/so codec rarely decides/i)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));
    await waitFor(() => {
      expect(useStore.getState().settings.duplicates.keeperOrder).toEqual(['health', 'resolution', 'codec', 'videoBitrate', 'duration', 'fps', 'size', 'audio']);
    });
  });

  test('reorders the codec preference without changing the rule order', async () => {
    render(<SettingsModal initialTab="duplicates" />);

    await userEvent.click(screen.getByRole('button', { name: /codec preference/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Move H.264 / AVC up' }));
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(useStore.getState().settings.duplicates.codecOrder.slice(0, 4)).toEqual(['av1', 'hevc', 'h264', 'vp9']);
    });
    expect(useStore.getState().settings.duplicates.keeperOrder).toEqual(['health', 'resolution', 'videoBitrate', 'duration', 'fps', 'size', 'codec', 'audio']);
  });

  test('duplicate settings are grouped, partial clip limits show with the search, and Advanced opens on request', async () => {
    render(<SettingsModal initialTab="duplicates" />);

    for (const title of ['Searching', 'Matching', 'Copies that differ', 'Partial clips', 'Keeping and deleting']) {
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    }
    expect(screen.queryByRole('spinbutton', { name: /minimum shared part/i })).toBeNull();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /find partial clips/i }), 'sound');
    expect(screen.getByRole('spinbutton', { name: /minimum shared part/i })).toBeTruthy();

    const advanced = screen.getByRole('button', { name: 'Advanced' });
    expect(advanced.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('combobox', { name: /sampling window/i })).toBeNull();
    await userEvent.click(advanced);
    expect(screen.getByRole('combobox', { name: /sampling window/i })).toBeTruthy();
  });

  test('the outline check applies to Visual similarity, recommends 75% and offers it back when turned off', async () => {
    render(<SettingsModal initialTab="duplicates" />);

    const outline = screen.getByRole('combobox', { name: /outline check/i }) as HTMLSelectElement;
    expect(outline.value).toBe('75');
    expect(outline.disabled).toBe(true);
    expect(screen.getByText(/pHash already compares outlines/i)).toBeTruthy();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: /comparison method/i }), 'visual');
    expect(outline.disabled).toBe(false);
    expect(screen.getByRole('option', { name: 'At least 75% (recommended)' })).toBeTruthy();

    await userEvent.selectOptions(outline, 'off');
    expect(screen.getByText(/same scene at another moment can show up as duplicates/i)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /use 75% \(recommended\)/i }));
    expect(outline.value).toBe('75');
    expect(screen.queryByText(/same scene at another moment can show up as duplicates/i)).toBeNull();

    await userEvent.selectOptions(outline, '85');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));
    await waitFor(() => {
      expect(useStore.getState().settings.duplicates.visualOutlineCheck).toBe(85);
    });
  });

  test('lists the tabs by task and groups each tab into titled sections', async () => {
    render(<SettingsModal initialTab="general" />);

    const tabs = Array.from(document.querySelectorAll('.settings-sidebar .tab-btn')).map((tab) => tab.textContent);
    expect(tabs).toEqual(['General', 'Grid & review', 'Library & cache', 'Duplicates', 'Processing', 'Keyboard shortcuts', 'Updates', 'About']);

    await userEvent.click(screen.getByRole('button', { name: 'Library & cache' }));
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['Scanning', 'Cache', 'After deleting']);
    expect(screen.getByRole('checkbox', { name: /remove empty source folders after delete/i })).toBeTruthy();
  });

  test('shows Appearance first and saves the selected color theme', async () => {
    render(<SettingsModal initialTab="general" />);

    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings[0]?.textContent).toBe('Appearance');

    const themeSelect = screen.getByRole('combobox', { name: /theme/i });
    expect((themeSelect as HTMLSelectElement).value).toBe('dark');
    expect(screen.getByRole('option', { name: 'Dark' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Light' })).toBeTruthy();

    await userEvent.selectOptions(themeSelect, 'light');
    expect(useStore.getState().settings.theme).toBe('dark');

    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.saveConfig).toHaveBeenCalled();
    });
    expect(useStore.getState().settings.theme).toBe('light');
  });

  test('starts a manual update check from the updates tab', async () => {
    render(<SettingsModal initialTab="updates" />);

    await userEvent.click(screen.getByRole('button', { name: /check for updates/i }));

    await waitFor(() => {
      expect(electronAPI.checkForUpdates).toHaveBeenCalledTimes(1);
    });
  });

  test('shows Microsoft Store-managed updates without direct update controls', async () => {
    electronAPI.getDistributionInfo.mockResolvedValue({
      channel: 'microsoft-store',
    });
    render(<SettingsModal initialTab="updates" />);

    expect(await screen.findByText(/Updates are managed and installed by Microsoft Store/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /check for updates/i })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /automatically check for updates/i })).toBeNull();
  });

  test('offers explicit installation timing when an update is ready', async () => {
    render(<SettingsModal initialTab="updates" />);

    electronAPI.emitUpdateStatus({ status: 'ready', version: '2.2.0' });

    const installButton = await screen.findByRole('button', { name: /update now to v2.2.0/i });
    expect(screen.getByRole('button', { name: /install on exit/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /ask me later/i })).toBeTruthy();
    await userEvent.click(installButton);

    await waitFor(() => {
      expect(electronAPI.installUpdate).toHaveBeenCalledTimes(1);
    });
  });

  test('shows when installation has been scheduled for app exit', async () => {
    render(<SettingsModal initialTab="updates" />);

    electronAPI.emitUpdateStatus({ status: 'scheduled', version: '2.2.0' });

    expect(await screen.findByText('v2.2.0 will install when VideoCull exits')).toBeTruthy();
    expect(screen.getByRole('button', { name: /update now to v2.2.0/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /ask me later/i })).toBeTruthy();
  });

  test('shows only rating and favorites as optional feature toggles', async () => {
    render(<SettingsModal initialTab="view" />);

    expect(await screen.findByLabelText(/5-star rating/i)).toBeTruthy();
    expect(screen.getByLabelText(/favorites/i)).toBeTruthy();
    expect(screen.queryByLabelText(/codec \/ resolution badges/i)).toBeNull();
    expect(screen.queryByLabelText(/incompatible codec indicator/i)).toBeNull();
    expect(screen.queryByLabelText(/global mute toggle/i)).toBeNull();
    expect(screen.queryByLabelText(/next undecided jump/i)).toBeNull();
  });

  test('shows the missing-subfolder cache cleanup toggle on the cache tab', async () => {
    render(<SettingsModal initialTab="library" />);

    expect(await screen.findByRole('checkbox', { name: /auto-clean stale cache after scans/i })).toBeTruthy();
  });

  test('shows the resolved cache path and provides open and copy actions', async () => {
    render(<SettingsModal initialTab="library" />);
    expect(await screen.findByText('C:\\Profile\\video-cache')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^open$/i }));
    await userEvent.click(screen.getByRole('button', { name: /copy path/i }));
    expect(electronAPI.openCacheFolder).toHaveBeenCalledWith('C:\\Profile\\video-cache');
    expect(electronAPI.copyCachePath).toHaveBeenCalledWith('C:\\Profile\\video-cache');
  });

  test('can return a custom central cache to the default location', async () => {
    const current = useStore.getState();
    useStore.setState({
      settings: {
        ...current.settings,
        cacheLocation: 'centralised',
        centralCachePath: 'D:\\VideoCull Cache',
      },
    });
    electronAPI.getCacheLocationInfo.mockResolvedValue({
      mode: 'centralised',
      locations: [{ label: 'Central cache', path: 'D:\\VideoCull Cache', ownership: 'external', available: true, disposableOnReset: false }],
    });
    electronAPI.migrateCacheSettings.mockResolvedValue({ status: 'no-cache', migrated: 0, errors: [] });

    render(<SettingsModal initialTab="library" />);
    await userEvent.click(await screen.findByRole('button', { name: /use default/i }));

    expect(await screen.findByText(/default cache location selected/i)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.migrateCacheSettings).toHaveBeenCalledWith(
        expect.objectContaining({ centralCachePath: 'D:\\VideoCull Cache' }),
        expect.objectContaining({ centralCachePath: null }),
        ['D:\\Media'],
      );
      expect(electronAPI.saveConfig).toHaveBeenCalled();
    });
    expect(useStore.getState().settings.centralCachePath).toBeNull();
  });

  test('keeps an explicit previous-install removal action in About', async () => {
    electronAPI.getLegacyInstallStatus.mockResolvedValue({
      installed: true,
      eligible: true,
      versionRelation: 'same',
      displayName: 'VideoCull 2.2.1',
    });
    render(<SettingsModal initialTab="about" />);
    const button = await screen.findByRole('button', { name: /remove videocull 2.2.1/i });
    await userEvent.click(button);
    expect(electronAPI.uninstallLegacyInstall).toHaveBeenCalledTimes(1);
  });

  test('shows the license notice and opens the bundled legal files and versioned source', async () => {
    render(<SettingsModal initialTab="about" />);

    expect(await screen.findByText(/free software under the GNU Affero General Public License v3\.0/i)).toBeTruthy();
    expect(screen.getByText(/without any warranty/i)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: /view license/i }));
    await userEvent.click(screen.getByRole('button', { name: /third-party notices/i }));
    await userEvent.click(screen.getByRole('button', { name: /source code for this version/i }));

    expect(electronAPI.openLegalFile.mock.calls).toEqual([['license'], ['notices']]);
    expect(electronAPI.openExternalUrl).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/github\.com\/StippieDot\/VideoCull\/tree\/v\d+\.\d+\.\d+/),
    );
  });

  test('warns in About when the installed direct edition is older', async () => {
    electronAPI.getLegacyInstallStatus.mockResolvedValue({
      installed: true,
      eligible: true,
      versionRelation: 'older',
      displayName: 'VideoCull 2.2.1',
      version: '2.2.1',
    });
    render(<SettingsModal initialTab="about" />);

    expect(await screen.findByText(/update it before switching between editions/i)).toBeTruthy();
  });

  test('explains thumbnail count rebuild and reuse behavior', async () => {
    render(<SettingsModal initialTab="processing" />);

    expect(await screen.findByText(/Raising this rebuilds the thumbnails of videos that need more frames\. Lowering it keeps the extra frames, so raising it again reuses them\./i)).toBeTruthy();
  });

  test('confirms before saving a thumbnail count increase when loaded videos have thumbnails', async () => {
    useStore.setState({
      videos: [makeVideo('a', { thumbnails: ['thumb_1.jpg'] })],
    });
    render(<SettingsModal initialTab="processing" />);

    await userEvent.selectOptions(screen.getAllByRole('combobox')[0]!, '9');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.confirmThumbnailRebuild).toHaveBeenCalledWith(6, 9, 1);
      expect(electronAPI.saveConfig).toHaveBeenCalled();
    });
  });

  test('keeps preferences open when thumbnail rebuild confirmation is cancelled', async () => {
    electronAPI.confirmThumbnailRebuild.mockResolvedValue(false);
    useStore.setState({
      videos: [makeVideo('a', { thumbnails: ['thumb_1.jpg'] })],
    });
    render(<SettingsModal initialTab="processing" />);

    await userEvent.selectOptions(screen.getAllByRole('combobox')[0]!, '9');
    await userEvent.click(screen.getByRole('button', { name: /save preferences/i }));

    await waitFor(() => {
      expect(electronAPI.confirmThumbnailRebuild).toHaveBeenCalledWith(6, 9, 1);
    });
    expect(electronAPI.saveConfig).not.toHaveBeenCalled();
    expect(useStore.getState().isSettingsModalOpen).toBe(true);
  });

  test('clusters the shortcuts by what they do and shows every one', async () => {
    render(<SettingsModal initialTab="shortcuts" />);

    expect(screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent))
      .toEqual(['Navigation', 'Decisions', 'Playback', 'While playing', 'App', 'Folders & search']);
    expect(document.querySelectorAll('.keybind-row')).toHaveLength(ALL_SHORTCUTS.length);
    expect(screen.queryByText('while playing')).toBeNull();
    expect(screen.getAllByText('not playing')).toHaveLength(2);
  });

  test('blocks saving while configurable shortcuts conflict', async () => {
    const current = useStore.getState();
    useStore.setState({
      settings: {
        ...current.settings,
        keyDelete: current.settings.keyKeep,
      },
    });

    render(<SettingsModal initialTab="shortcuts" />);

    expect(await screen.findByText(/conflicts with Mark as Keep/i)).toBeTruthy();
    const saveButton = screen.getByRole('button', { name: /save preferences/i }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    await userEvent.click(saveButton);
    expect(electronAPI.saveConfig).not.toHaveBeenCalled();
    expect(useStore.getState().isSettingsModalOpen).toBe(true);
  });

  test('searches settings across tabs, jumps to matching tab, and clears search with Escape', async () => {
    render(<SettingsModal initialTab="general" />);

    const searchInput = screen.getByRole('searchbox', { name: /search settings/i });
    await userEvent.type(searchInput, 'checkpoint');

    expect(await screen.findByText(/1 matching setting/i)).toBeTruthy();
    const hit = screen.getByRole('button', { name: /checkpoints/i });
    expect(hit.textContent).toContain('Duplicates');

    // Escape clears search without closing the Preferences dialog; a second Escape closes it.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect((searchInput as HTMLInputElement).value).toBe('');
    expect(useStore.getState().isSettingsModalOpen).toBe(true);

    await userEvent.type(searchInput, 'checkpoint');
    await userEvent.click(screen.getByRole('button', { name: /checkpoints/i }));

    expect((screen.getByRole('searchbox', { name: /search settings/i }) as HTMLInputElement).value).toBe('');
    expect(await screen.findByRole('spinbutton', { name: /checkpoint interval/i })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useStore.getState().isSettingsModalOpen).toBe(false);
  });

  test('closes Preferences on Escape when search contains only spaces', async () => {
    render(<SettingsModal initialTab="general" />);

    const searchInput = screen.getByRole('searchbox', { name: /search settings/i });
    await userEvent.type(searchInput, '   ');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useStore.getState().isSettingsModalOpen).toBe(false);
  });

  test('lets similarity inputs clear cleanly without firing a false low-similarity warning', async () => {
    render(<SettingsModal initialTab="duplicates" />);

    const simInput = screen.getByRole('spinbutton', { name: /similarity/i }) as HTMLInputElement;
    expect(screen.queryByText(/unrelated videos start to match/i)).toBeNull();
    await userEvent.clear(simInput);
    expect(simInput.value).toBe('');
    expect(screen.queryByText(/unrelated videos start to match/i)).toBeNull();
    fireEvent.blur(simInput);
    expect(simInput.value).toBe('90');
  });

  test('prevents saving an inverted custom sampling window', async () => {
    render(<SettingsModal initialTab="duplicates" />);

    await userEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /sampling window/i }), 'custom');
    const startInput = screen.getByRole('spinbutton', { name: 'Custom sampling window' }) as HTMLInputElement;
    const endInput = screen.getByRole('spinbutton', { name: 'Custom sampling window end' }) as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: '90' } });
    fireEvent.blur(startInput);
    fireEvent.change(endInput, { target: { value: '10' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));

    expect(useStore.getState().settings.duplicates.customStartPercent).toBe(5);
    expect(useStore.getState().settings.duplicates.customEndPercent).toBe(10);
  });
});
