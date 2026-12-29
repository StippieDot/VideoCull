import { useCallback, useEffect, useState } from 'react';
import type { LegacyInstallStatus } from '../types';
import { useT } from '../i18n';
import './StoreTransition.css';

export default function StoreTransition() {
  const t = useT();
  const [legacy, setLegacy] = useState<LegacyInstallStatus | null>(null);

  const refreshLegacy = useCallback(() => {
    void window.electronAPI?.getLegacyInstallStatus?.().then(setLegacy).catch(() => setLegacy(null));
  }, []);

  useEffect(() => {
    refreshLegacy();
    const unsubscribeReady = window.electronAPI?.onStoreTransitionReady?.(refreshLegacy);
    return () => unsubscribeReady?.();
  }, [refreshLegacy]);

  const dismissLegacy = async () => {
    await window.electronAPI?.dismissLegacyInstallPrompt?.();
    setLegacy((current) => current ? { ...current, promptDismissed: true } : current);
  };

  if (!legacy?.eligible || legacy.promptDismissed) return null;

  const messages = {
    older: {
      title: t('app.legacyOlderTitle'),
      detail: t('app.legacyOlderDetail'),
    },
    same: {
      title: t('app.legacySameTitle'),
      detail: t('app.legacySameDetail', { name: legacy.displayName || t('app.legacyDirectInstallation') }),
    },
    newer: {
      title: t('app.legacyNewerTitle'),
      detail: t('app.legacyNewerDetail'),
    },
    unknown: {
      title: t('app.legacyUnknownTitle'),
      detail: t('app.legacyUnknownDetail'),
    },
  } as const;
  const message = messages[legacy.versionRelation || 'unknown'];

  return (
    <aside className="legacy-install-banner" role="status">
      <span>
        <strong>{message.title}</strong>{' '}
        {message.detail}
      </span>
      <div>
        <button onClick={() => void window.electronAPI?.uninstallLegacyInstall?.()}>{t('app.openUninstaller')}</button>
        <button onClick={() => void dismissLegacy()}>{t('app.notNow')}</button>
      </div>
    </aside>
  );
}
