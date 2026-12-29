import useStore from './store';
import { fileManagerName, isPlayableInReview, modKeyName } from './utils';
import { currentLocale, t } from './i18n';
import type { AppMenuButtonArea, AppSettings, Video } from './types';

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

/** Opens a native app menu at a window position; resolves when it closes, with the sibling button the pointer moved to, if any. */
export async function openAppMenuAt(id: string, x: number, y: number, siblings: AppMenuButtonArea[] = []): Promise<string | null> {
  const api = window.electronAPI;
  if (!api) return null;
  try {
    const result = await api.openAppMenu(id, x, y, siblings);
    if (typeof result === 'string') return result;
    if (!result) reportCommandFailure(`Menu "${id}"`);
  } catch (err) {
    reportCommandFailure(`Menu "${id}"`, err);
  }
  return null;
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

/** Whether Play should use the default player: the setting decides, and holding Ctrl/Cmd picks the other player. */
export function playsExternally(event?: { ctrlKey: boolean; metaKey: boolean }): boolean {
  const otherPlayer = Boolean(event?.ctrlKey || event?.metaKey);
  return useStore.getState().settings.alwaysPlayExternally ? !otherPlayer : otherPlayer;
}

/** Whether Play opens this video in the default player: by choice, or because Review cannot play it. */
export function opensExternally(video: Video, event?: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return !isPlayableInReview(video, useStore.getState().settings.features.compatibilityCheck) || playsExternally(event);
}

/** Tooltip of a play button that follows playsExternally, for a video Review may not be able to play. */
export function playButtonTitle(video: Video, settings: AppSettings): string {
  if (!isPlayableInReview(video, settings.features.compatibilityCheck)) return t('card.openExternalTitle');
  return settings.alwaysPlayExternally
    ? t('card.openExternalByDefaultTitle', { mod: modKeyName() })
    : t('card.playInReviewTitle', { mod: modKeyName() });
}

/** Shows a video or folder in the file manager. */
export function revealInExplorer(path: string): Promise<void> {
  const name = fileManagerName();
  // English lower-cases the whole phrase ("Could not reveal in finder"); Japanese keeps the name as-is.
  const title = t('appCommands.couldNotRevealTitle', { fileManager: currentLocale() === 'ja' ? name : name.toLowerCase() });
  return runFileAction(`Reveal in ${name}`, title, path, window.electronAPI && (() => window.electronAPI.openInExplorer(path)));
}
