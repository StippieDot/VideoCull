import useStore from './store';
import { fileManagerName } from './utils';
import { currentLocale, t } from './i18n';

function reportCommandFailure(what: string, err?: unknown) {
  console.warn(`[app] ${what} failed:`, err ?? 'refused by the main process');
  useStore.getState().pushToast({
    title: t('appCommands.menuUnavailableTitle'),
    detail: t('appCommands.menuUnavailableDetail'),
    kind: 'error',
    dedupeKey: 'app-command-failed',
  });
}

/** Runs an app menu command by id; a command the main process refuses (disabled, stale id) is reported, not dropped. */
export async function runAppCommand(id: string): Promise<boolean> {
  const api = window.electronAPI;
  if (!api) return false;
  try {
    if (await api.runCommand(id)) return true;
    reportCommandFailure(`Command "${id}"`);
  } catch (err) {
    reportCommandFailure(`Command "${id}"`, err);
  }
  return false;
}

/** Opens a native app menu at a window position; resolves when it closes. */
export async function openAppMenuAt(id: string, x: number, y: number): Promise<void> {
  const api = window.electronAPI;
  if (!api) return;
  try {
    if (!(await api.openAppMenu(id, x, y))) reportCommandFailure(`Menu "${id}"`);
  } catch (err) {
    reportCommandFailure(`Menu "${id}"`, err);
  }
}

async function runFileAction(what: string, failureTitle: string, path: string, action: (() => Promise<boolean>) | undefined) {
  if (!action) return;
  try {
    if (await action()) return;
    console.warn(`[app] ${what} refused: ${path}`);
  } catch (err) {
    console.warn(`[app] ${what} failed: ${path}`, err);
  }
  useStore.getState().pushToast({
    title: failureTitle,
    detail: t('appCommands.fileActionFailedDetail'),
    kind: 'error',
    dedupeKey: `file-action-failed:${what}`,
  });
}

/** Opens a video in the default player; the main process refuses paths outside the loaded folders. */
export function openVideoExternally(path: string): Promise<void> {
  return runFileAction('Play externally', t('appCommands.couldNotPlayExternallyTitle'), path, window.electronAPI && (() => window.electronAPI.openVideo(path)));
}

/** Shows a video or folder in the file manager. */
export function revealInExplorer(path: string): Promise<void> {
  const name = fileManagerName();
  // English lower-cases the whole phrase ("Could not reveal in finder"); Japanese keeps the name as-is.
  const title = t('appCommands.couldNotRevealTitle', { fileManager: currentLocale() === 'ja' ? name : name.toLowerCase() });
  return runFileAction(`Reveal in ${name}`, title, path, window.electronAPI && (() => window.electronAPI.openInExplorer(path)));
}
