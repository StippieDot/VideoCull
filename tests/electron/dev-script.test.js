const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureMacDevAppBundle } = require('../../scripts/dev');

const tempDirs = [];

function createTempRepo() {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-dev-script-'));
  tempDirs.push(repoRoot);
  const electronApp = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app');
  const macOsDir = path.join(electronApp, 'Contents', 'MacOS');
  const contentsDir = path.join(electronApp, 'Contents');
  const frameworksDir = path.join(contentsDir, 'Frameworks');
  const resourcesDir = path.join(contentsDir, 'Resources');

  fs.mkdirSync(macOsDir, { recursive: true });
  fs.mkdirSync(frameworksDir, { recursive: true });
  fs.mkdirSync(resourcesDir, { recursive: true });

  const electronExec = path.join(macOsDir, 'Electron');
  fs.writeFileSync(electronExec, 'electron-binary-v1');
  fs.writeFileSync(
    path.join(contentsDir, 'Info.plist'),
    'CFBundleName=Electron\nCFBundleDisplayName=Electron\n',
  );
  fs.writeFileSync(path.join(resourcesDir, 'default_app.asar'), 'default-app');

  return { repoRoot, electronApp, electronExec };
}

function createFakeExec(calls, options = {}) {
  return (cmd, args) => {
    calls.push({ cmd, args: [...args] });
    if (cmd === '/bin/cp') {
      const hasCloneFlag = args[0] === '-c';
      const src = args[args.length - 2];
      const dst = args[args.length - 1];
      if (hasCloneFlag && options.failCloneCp) {
        if (options.partialStagingOnCloneFailure) {
          fs.mkdirSync(path.join(dst, 'Contents'), { recursive: true });
        }
        throw new Error('cp -c unsupported');
      }
      fs.cpSync(src, dst, { recursive: true });
      return '';
    }
    if (cmd === '/usr/bin/plutil') {
      if (options.failPlutil) throw new Error('plutil failed');
      const key = args[1];
      const value = args[3];
      const plistPath = args[4];
      const current = fs.readFileSync(plistPath, 'utf8');
      const next = current.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`);
      fs.writeFileSync(plistPath, next);
      return '';
    }
    if (cmd === '/usr/bin/codesign') {
      if (options.failCodesign) throw new Error('codesign failed');
      return '';
    }
    throw new Error(`Unexpected command: ${cmd}`);
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('ensureMacDevAppBundle', () => {
  it('returns electronPath unchanged on non-darwin platforms', () => {
    const { repoRoot, electronExec } = createTempRepo();
    const calls = [];
    const execFileSyncImpl = createFakeExec(calls);

    for (const platform of ['win32', 'linux']) {
      expect(ensureMacDevAppBundle(repoRoot, electronExec, { platform, execFileSyncImpl })).toBe(electronExec);
    }
    expect(calls).toEqual([]);
  });

  it('returns electronPath unchanged when path is not inside a .app/Contents/MacOS bundle', () => {
    const { repoRoot } = createTempRepo();
    const nonBundleExec = path.join(repoRoot, 'bin', 'electron');
    fs.mkdirSync(path.dirname(nonBundleExec), { recursive: true });
    fs.writeFileSync(nonBundleExec, 'binary');
    const calls = [];

    expect(
      ensureMacDevAppBundle(repoRoot, nonBundleExec, {
        platform: 'darwin',
        execFileSyncImpl: createFakeExec(calls),
      }),
    ).toBe(nonBundleExec);
    expect(calls).toEqual([]);
  });

  it('clones Electron.app, patches Info.plist, ad-hoc signs outer bundle, writes stamp, and preserves source', () => {
    const { repoRoot, electronApp, electronExec } = createTempRepo();
    const calls = [];
    const result = ensureMacDevAppBundle(repoRoot, electronExec, {
      platform: 'darwin',
      execFileSyncImpl: createFakeExec(calls),
    });

    const cacheDir = path.join(repoRoot, 'node_modules', '.cache', 'videocull-dev');
    const cachedApp = path.join(cacheDir, 'VideoCull.app');
    const expectedExec = path.join(cachedApp, 'Contents', 'MacOS', 'Electron');

    expect(result).toBe(expectedExec);
    expect(fs.existsSync(expectedExec)).toBe(true);
    expect(fs.existsSync(path.join(cachedApp, 'Contents', 'Resources', 'default_app.asar'))).toBe(true);
    expect(fs.existsSync(path.join(cachedApp, 'stamp.json'))).toBe(false);

    expect(calls).toEqual([
      { cmd: '/bin/cp', args: ['-c', '-pR', electronApp, path.join(cacheDir, 'VideoCull.app.tmp')] },
      {
        cmd: '/usr/bin/plutil',
        args: ['-replace', 'CFBundleName', '-string', 'VideoCull', path.join(cacheDir, 'VideoCull.app.tmp', 'Contents', 'Info.plist')],
      },
      {
        cmd: '/usr/bin/plutil',
        args: ['-replace', 'CFBundleDisplayName', '-string', 'VideoCull', path.join(cacheDir, 'VideoCull.app.tmp', 'Contents', 'Info.plist')],
      },
      {
        cmd: '/usr/bin/codesign',
        args: ['--force', '--sign', '-', path.join(cacheDir, 'VideoCull.app.tmp')],
      },
    ]);

    const codesignCall = calls.find((call) => call.cmd === '/usr/bin/codesign');
    expect(codesignCall?.args).not.toContain('--deep');
    expect(codesignCall?.args).not.toContain('--options');

    const patchedPlist = fs.readFileSync(path.join(cachedApp, 'Contents', 'Info.plist'), 'utf8');
    expect(patchedPlist).toContain('CFBundleName=VideoCull');
    expect(patchedPlist).toContain('CFBundleDisplayName=VideoCull');

    const sourcePlist = fs.readFileSync(path.join(electronApp, 'Contents', 'Info.plist'), 'utf8');
    expect(sourcePlist).toBe('CFBundleName=Electron\nCFBundleDisplayName=Electron\n');

    const stamp = JSON.parse(fs.readFileSync(path.join(cacheDir, 'stamp.json'), 'utf8'));
    expect(stamp.appName).toBe('VideoCull');
    expect(stamp.sourceExec).toBe(electronExec);
  });

  it('reuses the cached VideoCull.app without spawning commands when Electron is unchanged', () => {
    const { repoRoot, electronExec } = createTempRepo();
    const firstCalls = [];
    const firstResult = ensureMacDevAppBundle(repoRoot, electronExec, {
      platform: 'darwin',
      execFileSyncImpl: createFakeExec(firstCalls),
    });

    const secondCalls = [];
    const secondResult = ensureMacDevAppBundle(repoRoot, electronExec, {
      platform: 'darwin',
      execFileSyncImpl: createFakeExec(secondCalls),
    });

    expect(secondResult).toBe(firstResult);
    expect(secondCalls).toEqual([]);
  });

  it('rebuilds VideoCull.app when the source Electron binary changes', () => {
    const { repoRoot, electronExec } = createTempRepo();
    ensureMacDevAppBundle(repoRoot, electronExec, {
      platform: 'darwin',
      execFileSyncImpl: createFakeExec([]),
    });

    fs.writeFileSync(electronExec, 'electron-binary-v2-longer');

    const rebuildCalls = [];
    const rebuiltExec = ensureMacDevAppBundle(repoRoot, electronExec, {
      platform: 'darwin',
      execFileSyncImpl: createFakeExec(rebuildCalls),
    });

    expect(rebuildCalls.length).toBe(4);
    expect(fs.readFileSync(rebuiltExec, 'utf8')).toBe('electron-binary-v2-longer');
  });

  it('cleans partial staging dir and falls back to cp -pR when cp -c -pR fails', () => {
    const { repoRoot, electronApp, electronExec } = createTempRepo();
    const calls = [];
    const result = ensureMacDevAppBundle(repoRoot, electronExec, {
      platform: 'darwin',
      execFileSyncImpl: createFakeExec(calls, { failCloneCp: true, partialStagingOnCloneFailure: true }),
    });

    const cacheDir = path.join(repoRoot, 'node_modules', '.cache', 'videocull-dev');
    const cachedApp = path.join(cacheDir, 'VideoCull.app');
    expect(result).toBe(path.join(cachedApp, 'Contents', 'MacOS', 'Electron'));
    expect(calls.slice(0, 2)).toEqual([
      { cmd: '/bin/cp', args: ['-c', '-pR', electronApp, path.join(cacheDir, 'VideoCull.app.tmp')] },
      { cmd: '/bin/cp', args: ['-pR', electronApp, path.join(cacheDir, 'VideoCull.app.tmp')] },
    ]);
    expect(fs.existsSync(path.join(cachedApp, 'Electron.app'))).toBe(false);
    expect(fs.existsSync(path.join(cachedApp, 'Contents', 'Info.plist'))).toBe(true);
  });

  it('cleans up staging dir, warns, and falls back to electronPath when plutil or codesign fails', () => {
    for (const failureMode of [{ failPlutil: true }, { failCodesign: true }]) {
      const { repoRoot, electronExec } = createTempRepo();
      const warnings = [];
      const result = ensureMacDevAppBundle(repoRoot, electronExec, {
        platform: 'darwin',
        execFileSyncImpl: createFakeExec([], failureMode),
        warn: (...args) => warnings.push(args.join(' ')),
      });

      const cacheDir = path.join(repoRoot, 'node_modules', '.cache', 'videocull-dev');
      expect(result).toBe(electronExec);
      expect(fs.existsSync(path.join(cacheDir, 'VideoCull.app.tmp'))).toBe(false);
      expect(fs.existsSync(path.join(cacheDir, 'VideoCull.app'))).toBe(false);
      expect(warnings.length).toBe(1);
      expect(warnings[0]).toContain('Could not prepare macOS dev app bundle');
    }
  });
});
