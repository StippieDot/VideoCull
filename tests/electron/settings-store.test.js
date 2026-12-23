const { createSettingsStore } = require('../../electron/settings-store');

function memoryIo(initial = null, backup = null) {
  const io = {
    file: initial,
    backup,
    corrupt: [],
    keptBackups: [],
    failNextWrite: false,
    read: async () => io.file,
    readBackup: async () => io.backup,
    write: async (settings) => {
      if (io.failNextWrite) {
        io.failNextWrite = false;
        throw new Error('disk full');
      }
      io.file = JSON.stringify(settings);
    },
    writeBackup: async (settings) => { io.backup = JSON.stringify(settings); },
    keepCorrupt: async () => { io.corrupt.push(io.file); },
    keepBackup: async () => { io.keptBackups.push(io.backup); },
  };
  return io;
}

describe('settings-store', () => {
  it('loads a missing file as an empty profile', async () => {
    const store = createSettingsStore(memoryIo());
    await expect(store.load()).resolves.toEqual({ status: 'ok' });
    expect(store.get()).toEqual({});
  });

  it('reports a corrupt file, leaves it until the choice, and restores the backup', async () => {
    const io = memoryIo('{"theme": "da', JSON.stringify({ theme: 'light' }));
    const store = createSettingsStore(io);
    await expect(store.load()).resolves.toEqual({ status: 'corrupt', backupAvailable: true });
    // Quitting here must ask again next time.
    expect(io.file).toBe('{"theme": "da');
    await expect(store.recover('restore-backup')).resolves.toBe(true);
    expect(io.corrupt).toEqual(['{"theme": "da']);
    expect(io.keptBackups).toEqual([]);
    expect(store.get()).toEqual({ theme: 'light' });
    expect(JSON.parse(io.file)).toEqual({ theme: 'light' });
  });

  it('treats a non-object settings file as corrupt and can start from defaults', async () => {
    const io = memoryIo('[1, 2]');
    const store = createSettingsStore(io);
    expect((await store.load()).status).toBe('corrupt');
    await expect(store.recover('defaults')).resolves.toBe(false);
    expect(store.get()).toEqual({});
    expect(io.file).toBe('{}');
    expect(io.keptBackups).toEqual([]);
  });

  it('keeps the last good settings aside when starting from defaults instead', async () => {
    const good = JSON.stringify({ theme: 'light' });
    const io = memoryIo('{"theme": "da', good);
    const store = createSettingsStore(io);
    await store.load();
    await store.recover('defaults');
    expect(io.keptBackups).toEqual([good]);
    expect(io.backup).toBe('{}');
  });

  it('keeps the corrupt file in place when recovery cannot be written', async () => {
    const io = memoryIo('{"theme": "da', JSON.stringify({ theme: 'light' }));
    const store = createSettingsStore(io);
    await store.load();
    io.failNextWrite = true;
    await expect(store.recover('defaults')).rejects.toThrow('disk full');
    expect(io.file).toBe('{"theme": "da');
    expect(io.backup).toBe(JSON.stringify({ theme: 'light' }));
  });

  it('merges patches in order, so concurrent saves keep the newest value of each key', async () => {
    const io = memoryIo(JSON.stringify({ theme: 'dark', volume: 1 }));
    const store = createSettingsStore(io);
    await store.load();
    const results = await Promise.all([
      store.save({ theme: 'light' }),
      store.save({ volume: 0.5 }),
      store.save({ theme: 'dark' }),
    ]);
    expect(results).toEqual([true, true, true]);
    expect(JSON.parse(io.file)).toEqual({ theme: 'dark', volume: 0.5 });
    expect(JSON.parse(io.backup)).toEqual({ theme: 'dark', volume: 0.5 });
  });

  it('resolves false and keeps the last written copy when a write fails', async () => {
    const io = memoryIo(JSON.stringify({ theme: 'dark' }));
    const warn = vi.fn();
    const store = createSettingsStore({ ...io, read: io.read, write: (s) => io.write(s), warn });
    await store.load();
    io.failNextWrite = true;
    await expect(store.save({ theme: 'light' })).resolves.toBe(false);
    expect(store.get()).toEqual({ theme: 'dark' });
    expect(warn).toHaveBeenCalled();
    await expect(store.save({ volume: 0 })).resolves.toBe(true);
    expect(store.get()).toEqual({ theme: 'dark', volume: 0 });
  });

  it('normalizes every saved copy', async () => {
    const io = memoryIo();
    const store = createSettingsStore({ ...io, normalize: (s) => ({ ...s, theme: s.theme === 'light' ? 'light' : 'dark' }) });
    await store.load();
    await store.save({ theme: 'neon' });
    expect(store.get()).toEqual({ theme: 'dark' });
  });
});
