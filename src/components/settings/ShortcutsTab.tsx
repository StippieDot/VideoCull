import { RotateCcw } from 'lucide-react';
import type { AppSettings } from '../../types';
import { ALL_SHORTCUTS, describeShortcut, findConflict, shortcutSectionLabel, type Keybind, type KeybindSettingKey, type ShortcutGroup } from '../../keybinds';
import { DEFAULT_KEYBINDS } from '../../keybind-defaults';
import { modKeyName } from '../../utils';
import { useT, type MessageKey } from '../../i18n';
import KeybindInput from '../KeybindInput';

const KEYBIND_GROUPS: ShortcutGroup[] = ['Review mode', 'Global'];

// Group values must match the shortcut definitions; only the headings shown
// here are translated. Descriptions are translated in the definitions
// themselves (src/keybinds.ts).
const KEYBIND_GROUP_LABEL_KEYS: Record<ShortcutGroup, MessageKey> = {
  'Review mode': 'settings.shortcuts.groupReviewMode',
  Global: 'settings.shortcuts.groupGlobal',
};

interface ShortcutsTabProps {
  localSettings: AppSettings;
  currentBinds: Record<KeybindSettingKey, Keybind>;
  onKeybind: (id: KeybindSettingKey, bind: Keybind) => void;
  onResetKeybinds: () => void;
}

export default function ShortcutsTab({
  localSettings,
  currentBinds,
  onKeybind,
  onResetKeybinds,
}: ShortcutsTabProps) {
  const t = useT();
  return (
    <div className="settings-form">
      <div className="keybind-header-row">
        <span className="help-text">{t('settings.shortcuts.hint')}</span>
        <button className="btn-reset-keybinds" onClick={onResetKeybinds} title={t('settings.shortcuts.resetDefaultsTitle')}>
          <RotateCcw size={13} />
          {t('settings.shortcuts.resetDefaults')}
        </button>
      </div>

      {KEYBIND_GROUPS.map((group) => {
        const shortcuts = ALL_SHORTCUTS.filter((s) => s.group === group);
        if (shortcuts.length === 0) return null;
        const sections = [...new Set(shortcuts.map((s) => s.section))];
        return (
          <section key={group} className="settings-subsection">
            <h3 className="settings-subsection-title">{t(KEYBIND_GROUP_LABEL_KEYS[group])}</h3>
            {sections.map((section) => (
              <div key={section} className="keybind-group">
                <h4 className="keybind-group-title">{shortcutSectionLabel(section)}</h4>
                {shortcuts.filter((s) => s.section === section).map((shortcut) => {
                  const bind = (localSettings[shortcut.id] ?? DEFAULT_KEYBINDS[shortcut.id]) as Keybind;
                  const conflict = findConflict(shortcut.id, bind, currentBinds, localSettings.seekStepSecs);
                  return (
                    <div key={shortcut.id} className="form-group row keybind-row">
                      <label className="keybind-label">
                        {describeShortcut(shortcut.description, localSettings.seekStepSecs)}
                        {shortcut.context === 'not-playing' && (
                          <span className="keybind-context-tag">{t('settings.shortcuts.notPlaying')}</span>
                        )}
                      </label>
                      <KeybindInput
                        value={bind}
                        onChange={(newBind) => onKeybind(shortcut.id, newBind)}
                        conflict={conflict}
                      />
                      {conflict && (
                        <span className="help-text keybind-conflict-text">
                          {t('settings.shortcuts.conflictsWith', { name: conflict })}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
        );
      })}

      <p className="help-text" style={{ marginTop: 12 }}>
        <strong>{t('settings.shortcuts.noteLabel')}</strong>{t('settings.shortcuts.noteText', { modKey: modKeyName() })}
      </p>
    </div>
  );
}
