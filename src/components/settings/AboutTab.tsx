import { Code2, ExternalLink, FileText, HeartHandshake, RefreshCw, Trash2 } from 'lucide-react';
import type { LegacyInstallStatus, LegalFileName } from '../../types';
import { PRODUCT } from '../../product';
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
          <span>VideoCull Support</span>
          <ExternalLink size={13} />
        </button>
        <button className="about-link-btn" onClick={() => onOpenExternal(ABOUT_LINKS.repo)}>
          <Code2 size={16} />
          <span>GitHub Repository</span>
          <ExternalLink size={13} />
        </button>
        <button className="about-link-btn" onClick={() => onOpenExternal(ABOUT_LINKS.releases)}>
          <RefreshCw size={16} />
          <span>Releases / Changelog</span>
          <ExternalLink size={13} />
        </button>
      </div>

      <div className="about-support-row">
        <button className="about-support-btn" onClick={() => onOpenExternal(ABOUT_LINKS.sponsors)}>
          <HeartHandshake size={15} />
          GitHub Sponsors
        </button>
        <button className="about-support-btn" onClick={() => onOpenExternal(ABOUT_LINKS.paypal)}>
          <HeartHandshake size={15} />
          PayPal
        </button>
      </div>

      <div className="form-group settings-section-divider about-license">
        <label>License</label>
        <span className="help-text">
          © 2026 {PRODUCT.publisher}. {PRODUCT.displayName} is free software under the GNU Affero General
          Public License v3.0, provided without any warranty. It includes third-party components, such as
          FFmpeg, under their own licenses.
        </span>
        <div className="about-link-grid">
          <button className="about-link-btn" onClick={() => onOpenLegalFile('license')}>
            <FileText size={16} />
            <span>View license</span>
          </button>
          <button className="about-link-btn" onClick={() => onOpenLegalFile('notices')}>
            <FileText size={16} />
            <span>Third-party notices</span>
          </button>
          <button className="about-link-btn" onClick={() => onOpenExternal(sourceCodeUrl(appVersionLabel))}>
            <Code2 size={16} />
            <span>Source code for this version</span>
            <ExternalLink size={13} />
          </button>
        </div>
      </div>
      {legacyInstall?.eligible && (
        <div className="form-group settings-section-divider">
          <label>Previous direct installation</label>
          <span className="help-text">
            {legacyInstall.versionRelation === 'older'
              ? 'An older direct VideoCull installation was detected. Update it before switching between editions.'
              : legacyInstall.versionRelation === 'newer'
                ? 'A newer direct VideoCull installation was detected. Update the Microsoft Store edition before switching between editions.'
                : legacyInstall.versionRelation === 'same'
                  ? 'Both editions use the same VideoCull profile. Close both editions before removing the direct installation; shared and external cache folders are not deleted automatically.'
                  : 'The direct installation version could not be verified. Update both VideoCull editions before switching between them.'}
          </span>
          <button className="about-link-btn" onClick={() => void window.electronAPI?.uninstallLegacyInstall?.()}>
            <Trash2 size={16} />
            <span>Remove {legacyInstall.displayName || 'previous VideoCull installation'}</span>
            <ExternalLink size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
