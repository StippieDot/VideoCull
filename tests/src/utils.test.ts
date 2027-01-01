import { expect, test, vi } from 'vitest';
import {
  altKeyName,
  fileManagerName,
  foldPathCase,
  modKeyName,
  calcThumbGrid,
  describeThumbnailWork,
  detectVideoCompatibility,
  formatCodecLabel,
  formatDate,
  formatDeleteConfirmation,
  formatDuration,
  formatFps,
  isFolderShownByFilter,
  formatRecentPath,
  formatRelativeTime,
  formatPictureSizeNote,
  formatResolutionLabel,
  formatSize,
  getFolderLabel,
  isWebSupported,
} from '../../src/utils';
import { applyLanguageSetting } from '../../src/i18n';
import electronHelpers from '../../electron/main-helpers.js';
import { makeVideo } from '../helpers/videoFactory';

test('folder labels are relative to the loaded folder, also when that is a drive root', () => {
  const label = (path: string, roots: string[]) => getFolderLabel(makeVideo('x', { path }), roots);
  expect(label('P:\\AI\\Trips\\x.mp4', ['P:\\'])).toBe('AI / Trips');
  expect(label('P:\\x.mp4', ['P:\\'])).toBe('Root');
  expect(label('D:\\Media\\Trips\\x.mp4', ['D:\\Media'])).toBe('Trips');
  expect(label('D:\\Media\\Trips\\x.mp4', ['D:\\Media', 'P:\\'])).toBe('Media / Trips');
  expect(label('D:\\Media\\Trips\\Day1\\x.mp4', ['D:\\Media', 'P:\\'])).toBe('Media / Trips / Day1');
  expect(label('P:\\Clips\\x.mp4', ['D:\\Media', 'P:\\'])).toBe('P: / Clips');
  expect(label('C:\\videos\\subfolder\\x.mp4', ['C:\\', 'P:\\'])).toBe('C: / videos / subfolder');
});

test('format helpers produce user-facing strings for common values', () => {
  expect(formatSize(0)).toBe('0 B');
  expect(formatSize(1536)).toBe('2 KB');
  expect(formatDuration(null)).toBe('--:--');
  expect(formatDuration(65)).toBe('1:05');
  expect(formatDuration(3661)).toBe('1:01:01');
  expect(formatRecentPath('C:\\Videos\\Trips\\clip.mp4')).toBe('Trips / clip.mp4');
  expect(formatRecentPath('single')).toBe('single');
});

test('dates follow the chosen language, in the app and in the report', () => {
  const may = new Date(2026, 4, 3, 12).getTime();
  const options = { day: '2-digit', month: 'short', year: 'numeric' } as const;
  // English follows the system's regional format, like numbers do.
  const systemDate = new Date(may).toLocaleDateString(undefined, options);
  try {
    applyLanguageSetting('en');
    expect(formatDate(may)).toBe(systemDate);
    expect(electronHelpers.formatDate(may, 'en')).toBe(systemDate);
    applyLanguageSetting('ja');
    expect(formatDate(may)).toBe('2026年5月03日');
    expect(electronHelpers.formatDate(may, 'ja')).toBe('2026年5月03日');
    expect(electronHelpers.formatDate(null, 'en')).toBe('--');
  } finally {
    applyLanguageSetting('auto');
  }
});

test('formatRelativeTime buckets minutes, hours, and days', () => {
  vi.spyOn(Date, 'now').mockReturnValue(10 * 24 * 60 * 60 * 1000);

  expect(formatRelativeTime(undefined)).toBe('unknown');
  expect(formatRelativeTime(Date.now() - 30 * 60 * 1000)).toBe('30m ago');
  expect(formatRelativeTime(Date.now() - 3 * 60 * 60 * 1000)).toBe('3h ago');
  expect(formatRelativeTime(Date.now() - 2 * 24 * 60 * 60 * 1000)).toBe('2d ago');
});

test('thumbnail grid layout matches common thumbnail counts', () => {
  expect(calcThumbGrid(1)).toEqual({ cols: 1, rows: 1 });
  expect(calcThumbGrid(6)).toEqual({ cols: 3, rows: 2 });
  expect(calcThumbGrid(5)).toEqual({ cols: 3, rows: 2 });
});

test('web support and compatibility detection match supported and unsupported formats', () => {
  expect(isWebSupported('video.MP4')).toBe(true);
  expect(isWebSupported('video.avi')).toBe(false);
  expect(isWebSupported('video.ogg')).toBe(true);
  expect(isWebSupported('video.ogv')).toBe(true);

  expect(detectVideoCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'clip.mp4')).toBe(true);
  expect(detectVideoCompatibility(null, 'vp9', 'clip.webm')).toBe(true);
  expect(detectVideoCompatibility('ogg', 'vp9', 'clip.ogg')).toBe(true);
  expect(detectVideoCompatibility('ogg', 'vp9', 'clip.ogv')).toBe(true);
  expect(detectVideoCompatibility('avi', 'h264', 'clip.avi')).toBe(false);
  expect(detectVideoCompatibility('matroska,webm', 'wmv3', 'clip.mkv')).toBe(false);
  expect(detectVideoCompatibility(null, null, 'clip.mov')).toBe(true);
  expect(detectVideoCompatibility('mpegts', null, 'clip.ts')).toBe(false);
  expect(detectVideoCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'clip.3gp')).toBe(false);
  expect(detectVideoCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'clip.3g2')).toBe(false);
  expect(detectVideoCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'mpeg4', 'clip.mp4')).toBe(false);
  expect(detectVideoCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'mp4v', 'clip.mp4')).toBe(false);
  expect(detectVideoCompatibility('mxf', 'mpeg4', 'clip.mxf')).toBe(false);
  expect(detectVideoCompatibility('dv', 'dvvideo', 'clip.dv')).toBe(false);
});

test('codec, resolution, and fps labels are formatted for display', () => {
  expect(formatCodecLabel('h264')).toBe('H.264');
  expect(formatCodecLabel('xvid')).toBe('XVID');
  expect(formatCodecLabel(null)).toBe('');
  expect(formatResolutionLabel(3840, 2160)).toBe('4K');
  expect(formatResolutionLabel(2560, 1440)).toBe('1440p');
  expect(formatResolutionLabel(1920, 1080)).toBe('1080p');
  expect(formatResolutionLabel(1080, 1920)).toBe('1080p');
  expect(formatResolutionLabel(854, 480)).toBe('480p');
  expect(formatResolutionLabel(null, 480)).toBe('');
  // With black bars, the picture inside them is named when it is smaller than the frame.
  expect(formatPictureSizeNote(1138, 640, { width: 1138, height: 480 })).toBe('480p picture inside black bars (1138×480 of a 1138×640 frame)');
  // Bars that leave the label unchanged are still explained.
  expect(formatPictureSizeNote(1080, 2340, { width: 1080, height: 1974 })).toBe('1080p picture inside black bars (1080×1974 of a 1080×2340 frame)');
  expect(formatPictureSizeNote(1920, 1080, { width: 1920, height: 1080 })).toBeUndefined();
  expect(formatPictureSizeNote(null, null, { width: 1920, height: 800 })).toBeUndefined();
  expect(formatPictureSizeNote(854, 480, null)).toBeUndefined();
  expect(formatFps(30)).toBe('30fps');
  expect(formatFps(29.97)).toBe('29.97fps');
  expect(formatFps(null)).toBe('');
});

test('delete confirmation describes recycle bin, fallback, and empty-folder cleanup', () => {
  expect(formatDeleteConfirmation({
    count: 2,
    sizeBytes: 1536,
    removeEmptyFoldersAfterDelete: true,
  })).toBe('Move 2 marked videos (2 KB) to the Recycle Bin? If the Recycle Bin is unavailable, VideoCull will ask before permanently deleting. Empty source folders will be cleaned up when they are truly empty.');
});

test('macOS and Linux call it the Trash', () => {
  vi.stubGlobal('window', { electronAPI: { platform: 'linux' } });
  try {
    expect(formatDeleteConfirmation({ count: 1, sizeBytes: 1024, removeEmptyFoldersAfterDelete: false }))
      .toBe('Move 1 marked video (1 KB) to the Trash? If the Trash is unavailable, VideoCull will ask before permanently deleting. Empty source folders will not be removed.');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('names, shortcuts and path case follow the platform', () => {
  const on = (platform: string) => vi.stubGlobal('window', { electronAPI: { platform } });
  try {
    on('win32');
    expect([fileManagerName(), modKeyName(), altKeyName(), foldPathCase('D:\\Media')]).toEqual(['Explorer', 'Ctrl', 'Alt', 'd:\\media']);
    on('darwin');
    expect([fileManagerName(), modKeyName(), altKeyName(), foldPathCase('/Users/Media')]).toEqual(['Finder', 'Cmd', 'Option', '/Users/Media']);
    on('linux');
    expect([fileManagerName(), modKeyName(), altKeyName(), foldPathCase('/media/Clips')]).toEqual(['File Manager', 'Ctrl', 'Alt', '/media/Clips']);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a folder filter shows a folder only when its own videos pass the filter', () => {
  const filter = { path: 'D:\\Media\\Trips', includeSubfolders: true };
  expect(isFolderShownByFilter('D:\\Media\\Trips\\Day1', filter)).toBe(true);
  expect(isFolderShownByFilter('d:/media/trips', filter)).toBe(true);
  expect(isFolderShownByFilter('D:\\Media', filter)).toBe(false);
  expect(isFolderShownByFilter('D:\\Media\\Other', filter)).toBe(false);
  expect(isFolderShownByFilter('D:\\Media\\Trips\\Day1', { ...filter, includeSubfolders: false })).toBe(false);
  expect(isFolderShownByFilter('D:\\Media', null)).toBe(true);
});

test('describeThumbnailWork only calls it a rebuild when videos already had thumbnails', () => {
  expect(describeThumbnailWork(3, 0, 12)).toBe('Thumbnails were created for 3 videos.');
  expect(describeThumbnailWork(1, 0, 12)).toBe('Thumbnails were created for 1 video.');
  expect(describeThumbnailWork(0, 2, 12)).toBe('2 videos were rebuilt to 12 frames.');
  expect(describeThumbnailWork(0, 1, 5)).toBe('1 video was rebuilt to 5 frames.');
  expect(describeThumbnailWork(4, 2, 12)).toBe('2 videos were rebuilt to 12 frames and 4 videos got new thumbnails.');
});
