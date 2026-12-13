import { RotateCcw } from 'lucide-react';
import type { AppSettings } from '../../types';
import { ALL_SHORTCUTS, describeShortcut, findConflict, type Keybind, type KeybindSettingKey, type ShortcutGroup } from '../../keybinds';
import { DEFAULT_KEYBINDS } from '../../keybind-defaults';
import { modKeyName } from '../../utils';
import KeybindInput from '../KeybindInput';

const KEYBIND_GROUPS: ShortcutGroup[] = ['Review mode', 'Global'];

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
  return (
    <div className="settings-form">
      <div className="keybind-header-row">
        <span className="help-text">Click a key to record a new shortcut. Escape cancels recording.</span>
        <button className="btn-reset-keybinds" onClick={onResetKeybinds} title="Reset all keybinds to defaults">
          <RotateCcw size={13} />
          Reset defaults
        </button>
      </div>

      {KEYBIND_GROUPS.map((group) => {
        const shortcuts = ALL_SHORTCUTS.filter((s) => s.group === group);
        if (shortcuts.length === 0) return null;
        const sections = [...new Set(shortcuts.map((s) => s.section))];
        return (
          <section key={group} className="settings-subsection">
            <h3 className="settings-subsection-title">{group}</h3>
            {sections.map((section) => (
              <div key={section} className="keybind-group">
                <h4 className="keybind-group-title">{section}</h4>
                {shortcuts.filter((s) => s.section === section).map((shortcut) => {
                  const bind = (localSettings[shortcut.id] ?? DEFAULT_KEYBINDS[shortcut.id]) as Keybind;
                  const conflict = findConflict(shortcut.id, bind, currentBinds, localSettings.seekStepSecs);
                  return (
                    <div key={shortcut.id} className="form-group row keybind-row">
                      <label className="keybind-label">
                        {describeShortcut(shortcut.description, localSettings.seekStepSecs)}
                        {shortcut.context === 'not-playing' && (
                          <span className="keybind-context-tag">not playing</span>
                        )}
                      </label>
                      <KeybindInput
                        value={bind}
                        onChange={(newBind) => onKeybind(shortcut.id, newBind)}
                        conflict={conflict}
                      />
                      {conflict && (
                        <span className="help-text keybind-conflict-text">
                          Conflicts with {conflict}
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
        <strong>Note:</strong> Esc always closes/stops. System shortcuts ({modKeyName()}+O, F5, etc.) cannot be rebound here.
      </p>
    </div>
  );
}
