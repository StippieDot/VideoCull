// @ts-check
const path = require('path');
const { execFile } = require('child_process');

/**
 * Which physical disk a file is on and whether it is a hard disk, so processing can cap work per disk.
 * Classification runs once in the background with a timeout; until it is known (or where it cannot be
 * known) a drive counts as `unknown`, which adds no cap of its own.
 */

// shortcut: 2 parallel reads per hard disk is a guess until the baseline measurements exist; tune it from them.
const HDD_DEVICE_CAP = 2;
const CLASSIFY_TIMEOUT_MS = 8000;

const WINDOWS_DISK_QUERY = [
  '$disks = @{}',
  'Get-PhysicalDisk | ForEach-Object { $disks[[string]$_.DeviceId] = [string]$_.MediaType }',
  'Get-Partition | Where-Object DriveLetter | ForEach-Object { "$($_.DriveLetter)|$($_.DiskNumber)|$($disks[[string]$_.DiskNumber])" }',
].join('; ');

/**
 * @param {string} text lines of `letter|diskNumber|mediaType`
 * @returns {Map<string, { disk: string, kind: 'hdd' | 'ssd' | 'unknown' }>} keyed by upper-case drive letter
 */
function parseWindowsDiskList(text) {
  const drives = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const [letter, disk, mediaType] = line.trim().split('|');
    if (!/^[A-Za-z]$/.test(letter ?? '') || !/^\d+$/.test(disk ?? '')) continue;
    const type = (mediaType ?? '').trim().toUpperCase();
    drives.set(letter.toUpperCase(), { disk, kind: type === 'HDD' ? 'hdd' : type === 'SSD' ? 'ssd' : 'unknown' });
  }
  return drives;
}

/** @param {string} filePath @param {string} platform */
function rootOf(filePath, platform) {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  return pathImpl.parse(pathImpl.resolve(filePath)).root.toUpperCase();
}

/** @returns {Promise<string>} */
function runWindowsDiskQuery() {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_DISK_QUERY], { windowsHide: true, timeout: CLASSIFY_TIMEOUT_MS }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

/**
 * @param {{ platform?: string, query?: () => Promise<string>, hddCap?: number, log?: (message: string, detail?: unknown) => void }} [options]
 */
function createStorageDevices({ platform = process.platform, query = runWindowsDiskQuery, hddCap = HDD_DEVICE_CAP, log = () => {} } = {}) {
  /** @type {Map<string, { disk: string, kind: 'hdd' | 'ssd' | 'unknown' }>} */
  let drives = new Map();
  /** @type {Promise<void> | null} */
  let started = null;

  return {
    /** Starts classification once; never rejects. */
    start() {
      // shortcut: only Windows drives are classified; macOS and Linux disks stay `unknown` until a probe exists there.
      if (started || platform !== 'win32') return started ?? Promise.resolve();
      started = query()
        .then((text) => {
          drives = parseWindowsDiskList(text);
          log('[storage] Classified drives', Object.fromEntries(drives));
        })
        .catch((error) => log('[storage] Drive classification failed; drives stay unknown', error?.message || String(error)));
      return started;
    },
    /**
     * The scheduling key and cap for a file. Partitions on one disk share a key; a network share is its
     * own key with no cap.
     * @param {string} filePath
     * @returns {{ key: string, cap: number }}
     */
    deviceOf(filePath) {
      const root = rootOf(filePath, platform);
      const letter = /^([A-Z]):\\$/.exec(root)?.[1];
      const drive = letter ? drives.get(letter) : undefined;
      if (!drive) return { key: root, cap: Infinity };
      return { key: `disk:${drive.disk}`, cap: drive.kind === 'hdd' ? hddCap : Infinity };
    },
  };
}

module.exports = { createStorageDevices, parseWindowsDiskList, HDD_DEVICE_CAP };
