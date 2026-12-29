import { Code2, ExternalLink, FileText, HeartHandshake, RefreshCw, Trash2 } from 'lucide-react';
import type { LegacyInstallStatus, LegalFileName } from '../../types';
import { PRODUCT } from '../../product';
import { useT } from '../../i18n';
import videoCullIcon from '../../assets/videocull-icon.png';
import { ABOUT_LINKS, sourceCodeUrl } from './shared';

interface AboutTabProps {
  appVersionLabel: string;
  legacyInstall: LegacyInstallStatus | null;
  onOpenExternal: (url: string) => void;
  onOpenLegalFile: (name: LegalFileName) => void;
}

export default function AboutTab({
  appVersionLabel,
  legacyInstall,
  onOpenExternal,
  onOpenLegalFile,
}: AboutTabProps) {
  const t = useT();
  return (
    <div className="settings-form about-panel">
      <div className="about-header">
        <img className="about-mark" src={videoCullIcon} alt="" draggable={false} />
        <div>
          <h3>{PRODUCT.displayName}</h3>
          <span className="version-display">v{appVersionLabel}</span>
        </div>
      </div>

      <div className="about-link-grid">
        <button className="about-link-btn" onClick={() => onOpenExternal(ABOUT_LINKS.support)}>
          <HeartHandshake size={16} />
          <span>{t('settings.about.support')}</span>
          <ExternalLink size={13} />
        </button>
        <button className="about-link-btn" onClick={() => onOpenExternal(ABOUT_LINKS.repo)}>
          <Code2 size={16} />
          <span>{t('settings.about.githubRepository')}</span>
          <ExternalLink size={13} />
        </button>
        <button className="about-link-btn" onClick={() => onOpenExternal(ABOUT_LINKS.releases)}>
          <RefreshCw size={16} />
          <span>{t('settings.about.releasesChangelog')}</span>
          <ExternalLink size={13} />
        </button>
      </div>

      <div className="about-support-row">
        <button className="about-support-btn" onClick={() => onOpenExternal(ABOUT_LINKS.sponsors)}>
          <HeartHandshake size={15} />
          {t('settings.about.githubSponsors')}
        </button>
        <button className="about-support-btn" onClick={() => onOpenExternal(ABOUT_LINKS.paypal)}>
          <HeartHandshake size={15} />
          {t('settings.about.paypal')}
        </button>
      </div>

      <div className="form-group settings-section-divider about-license">
        <label>{t('settings.about.license')}</label>
        <span className="help-text">
          {t('settings.about.licenseText', { publisher: PRODUCT.publisher, appName: PRODUCT.displayName })}
        </span>
        <div className="about-link-grid">
          <button className="about-link-btn" onClick={() => onOpenLegalFile('license')}>
            <FileText size={16} />
            <span>{t('settings.about.viewLicense')}</span>
          </button>
          <button className="about-link-btn" onClick={() => onOpenLegalFile('notices')}>
            <FileText size={16} />
            <span>{t('settings.about.thirdPartyNotices')}</span>
          </button>
          <button className="about-link-btn" onClick={() => onOpenExternal(sourceCodeUrl(appVersionLabel))}>
            <Code2 size={16} />
            <span>{t('settings.about.sourceCodeForVersion')}</span>
            <ExternalLink size={13} />
          </button>
        </div>
      </div>
      {legacyInstall?.eligible && (
        <div className="form-group settings-section-divider">
          <label>{t('settings.about.previousDirectInstall')}</label>
          <span className="help-text">
            {t(legacyInstall.versionRelation === 'older'
              ? 'settings.about.legacyOlder'
              : legacyInstall.versionRelation === 'newer'
                ? 'settings.about.legacyNewer'
                : legacyInstall.versionRelation === 'same'
                  ? 'settings.about.legacySame'
                  : 'settings.about.legacyUnknown')}
          </span>
          <button className="about-link-btn" onClick={() => void window.electronAPI?.uninstallLegacyInstall?.()}>
            <Trash2 size={16} />
            <span>{t('settings.about.removeLegacy', { name: legacyInstall.displayName || t('settings.about.previousInstallationName') })}</span>
            <ExternalLink size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
