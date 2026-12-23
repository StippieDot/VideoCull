// @ts-check
// Main owns the one in-memory copy of settings.json. Every write is a patch merged onto that copy and
// written atomically, one at a time, so a stale snapshot from the renderer can never overwrite newer keys.

/** @typedef {Record<string, unknown>} Settings */

/**
 * @typedef {object} SettingsStoreIo
 * @property {() => Promise<string | null>} read Settings file text, or null when it does not exist.
 * @property {() => Promise<string | null>} readBackup Last good copy's text, or null when there is none.
 * @property {(settings: Settings) => Promise<void>} write Atomic replace of the settings file.
 * @property {(settings: Settings) => Promise<void>} writeBackup Atomic replace of the last good copy.
 * @property {() => Promise<void>} keepCorrupt Copies the unreadable file aside.
 * @property {() => Promise<void>} keepBackup Copies the last good copy aside.
 * @property {(settings: Settings) => Settings} [normalize]
 * @property {(message: string, error?: unknown) => void} [warn]
 */

/** @param {string | null} text @returns {Settings | null} null when the text is not a settings object. */
function parseSettings(text) {
  if (text === null) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** @param {SettingsStoreIo} io */
function createSettingsStore(io) {
  const normalize = io.normalize ?? ((settings) => settings);
  /** @type {Settings} */
  let current = {};
  /** @type {Promise<unknown>} */
  let writes = Promise.resolve();

  /**
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  function serialize(task) {
    const next = writes.then(task, task);
    writes = next.catch(() => {});
    return next;
  }

  /** @param {Settings} next */
  async function commit(next) {
    await io.write(next);
    current = next;
    // The backup only helps recover from corruption; the save itself already succeeded.
    await io.writeBackup(next).catch((error) => io.warn?.('[settings] Could not update settings backup:', error));
  }

  return {
    /**
     * Reads settings.json once. A missing file is an empty profile. An unreadable one is reported and left
     * in place until `recover`, so quitting without a choice asks again at the next start. The caller must
     * call `recover` before cache-dependent work starts.
     * @returns {Promise<{ status: 'ok' } | { status: 'corrupt', backupAvailable: boolean }>}
     */
    async load() {
      const text = await io.read();
      const parsed = text === null ? {} : parseSettings(text);
      if (parsed) {
        current = parsed;
        return { status: 'ok' };
      }
      current = {};
      return { status: 'corrupt', backupAvailable: parseSettings(await io.readBackup()) !== null };
    },

    /**
     * After a corrupt load: restores the last good copy, or starts from an empty profile. The unreadable
     * file, and a last good copy that is not used, are kept aside before anything is written.
     * Resolves true when the backup was restored.
     * @param {'restore-backup' | 'defaults'} choice
     * @returns {Promise<boolean>}
     */
    recover(choice) {
      return serialize(async () => {
        const backup = parseSettings(await io.readBackup());
        const restored = choice === 'restore-backup' ? backup : null;
        await io.keepCorrupt();
        // `commit` also replaces the backup.
        if (backup && !restored) await io.keepBackup();
        await commit(normalize(restored ?? {}));
        return restored !== null;
      });
    },

    /** @returns {Settings} */
    get() {
      return current;
    },

    /**
     * Merges changed top-level keys onto the current copy. Resolves false (never throws) when the write
     * failed; the in-memory copy then stays at the last value that reached the disk.
     * @param {Settings} patch
     * @returns {Promise<boolean>}
     */
    save(patch) {
      return serialize(async () => {
        try {
          await commit(normalize({ ...current, ...patch }));
          return true;
        } catch (error) {
          io.warn?.('[settings] Could not save settings:', error);
          return false;
        }
      });
    },
  };
}

module.exports = { createSettingsStore, parseSettings };
