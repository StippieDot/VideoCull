const { execFileSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const product = require('../product.json');

/**
 * Wayland shells ignore the icon a window sets and take it from the desktop entry whose
 * StartupWMClass matches the app ID ("videocull", from desktopName in package.json). A packaged
 * build gets that entry when it is installed; in development nothing provides one, so the shell
 * shows a generic icon. This hidden entry only supplies the icon and never shows in the app list.
 */
function ensureLinuxDevDesktopEntry(repoRoot, electronPath) {
  if (process.platform !== 'linux') return;
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const file = path.join(dataHome, 'applications', 'videocull-dev.desktop');
  const entry = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=VideoCull (development)',
    `Exec="${electronPath}" "${repoRoot}"`,
    `Icon=${path.join(repoRoot, 'src', 'assets', 'videocull-icon.png')}`,
    'StartupWMClass=videocull',
    'NoDisplay=true',
    '',
  ].join('\n');
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === entry) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, entry);
  } catch (error) {
    console.warn(`Could not write ${file}; the window may show a generic icon:`, error.message);
  }
}

/**
 * macOS reads the bold menu-bar title and Dock tooltip from the launching .app bundle's
 * Info.plist and directory name, ignoring app.setName() in dev. Clone Electron.app into
 * node_modules/.cache so node_modules/electron stays untouched, patch CFBundleName and
 * CFBundleDisplayName, and re-sign only the outer bundle ad-hoc (no --deep or --options
 * runtime, keeping framework signatures intact and allowing JIT / unsigned native addons).
 */
function ensureMacDevAppBundle(repoRoot, electronPath, deps = {}) {
  const {
    platform = process.platform,
    fsImpl = fs,
    execFileSyncImpl = execFileSync,
    pathImpl = path,
    appName = product.displayName,
    warn = console.warn,
  } = deps;

  if (platform !== 'darwin') return electronPath;

  const macOsDir = pathImpl.dirname(electronPath);
  const contentsDir = pathImpl.dirname(macOsDir);
  const sourceApp = pathImpl.dirname(contentsDir);
  const execName = pathImpl.basename(electronPath);
  if (
    pathImpl.basename(macOsDir) !== 'MacOS' ||
    pathImpl.basename(contentsDir) !== 'Contents' ||
    !sourceApp.endsWith('.app')
  ) {
    return electronPath;
  }

  const cacheDir = pathImpl.join(repoRoot, 'node_modules', '.cache', 'videocull-dev');
  const targetApp = pathImpl.join(cacheDir, `${appName}.app`);
  const stagingApp = pathImpl.join(cacheDir, `${appName}.app.tmp`);
  const targetExec = pathImpl.join(targetApp, 'Contents', 'MacOS', execName);
  const stampFile = pathImpl.join(cacheDir, 'stamp.json');

  try {
    const sourceStat = fsImpl.statSync(electronPath);
    const expectedStamp = {
      version: 1,
      appName,
      sourceExec: electronPath,
      sourceMtimeMs: sourceStat.mtimeMs,
      sourceSize: sourceStat.size,
    };

    if (fsImpl.existsSync(targetExec)) {
      try {
        const cachedStamp = JSON.parse(fsImpl.readFileSync(stampFile, 'utf8'));
        if (
          cachedStamp &&
          cachedStamp.version === expectedStamp.version &&
          cachedStamp.appName === expectedStamp.appName &&
          cachedStamp.sourceExec === expectedStamp.sourceExec &&
          cachedStamp.sourceMtimeMs === expectedStamp.sourceMtimeMs &&
          cachedStamp.sourceSize === expectedStamp.sourceSize
        ) {
          return targetExec;
        }
      } catch {
        // Missing or unreadable stamp: rebuild the cached dev bundle.
      }
    }

    fsImpl.mkdirSync(cacheDir, { recursive: true });
    fsImpl.rmSync(stagingApp, { recursive: true, force: true });

    try {
      execFileSyncImpl('/bin/cp', ['-c', '-pR', sourceApp, stagingApp], { stdio: 'pipe' });
    } catch {
      // Clear partial staging dir so POSIX cp -R does not nest Electron.app inside it.
      fsImpl.rmSync(stagingApp, { recursive: true, force: true });
      execFileSyncImpl('/bin/cp', ['-pR', sourceApp, stagingApp], { stdio: 'pipe' });
    }

    const targetPlist = pathImpl.join(stagingApp, 'Contents', 'Info.plist');
    execFileSyncImpl('/usr/bin/plutil', ['-replace', 'CFBundleName', '-string', appName, targetPlist], { stdio: 'pipe' });
    execFileSyncImpl('/usr/bin/plutil', ['-replace', 'CFBundleDisplayName', '-string', appName, targetPlist], { stdio: 'pipe' });
    execFileSyncImpl('/usr/bin/codesign', ['--force', '--sign', '-', stagingApp], { stdio: 'pipe' });

    fsImpl.rmSync(targetApp, { recursive: true, force: true });
    fsImpl.renameSync(stagingApp, targetApp);
    fsImpl.writeFileSync(stampFile, JSON.stringify(expectedStamp, null, 2));

    return targetExec;
  } catch (error) {
    try {
      fsImpl.rmSync(stagingApp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on fallback.
    }
    warn('Could not prepare macOS dev app bundle; the menu bar and Dock may show Electron:', error.message);
    return electronPath;
  }
}

async function main() {
  const { createServer } = require('vite');
  const repoRoot = path.join(__dirname, '..');
  const server = await createServer({
    configFile: path.join(repoRoot, 'vite.config.js'),
    server: { port: 5173 },
  });

  await server.listen();

  const resolvedPort = server.config.server.port;
  const address = server.httpServer?.address();
  const port =
    typeof address === 'object' && address && 'port' in address
      ? address.port
      : resolvedPort;

  console.log(`\n  Vite dev server running on http://localhost:${port}\n`);

  const electronPath = require('electron');
  ensureLinuxDevDesktopEntry(repoRoot, electronPath);
  const launchPath = ensureMacDevAppBundle(repoRoot, electronPath);
  const electron = spawn(launchPath, ['.'], {
    stdio: 'inherit',
    cwd: repoRoot,
    env: { ...process.env, VITE_DEV_SERVER_PORT: String(port) },
  });

  const shutdown = (code = 0) => {
    electron.kill();
    void server.close();
    process.exit(code);
  };

  electron.on('close', (code) => {
    void server.close();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', () => shutdown());
  process.on('SIGTERM', () => shutdown());
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Dev launcher failed:', error);
    process.exit(1);
  });
}

module.exports = {
  ensureLinuxDevDesktopEntry,
  ensureMacDevAppBundle,
};
