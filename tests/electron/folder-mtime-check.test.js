const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runProbe } = require('../../scripts/folder-mtime-check');

describe('folder-mtime-check', () => {
  it('reports every step as changed on a local drive and leaves nothing behind', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'mtime-check-'));
    try {
      const results = await runProbe(parent, { waitMs: 50 });
      expect(results.map((result) => result.step)).toEqual(['add', 'rename', 'remove']);
      expect(results.every((result) => result.changedAtOnce && result.changedLater)).toBe(true);
      expect(await fs.readdir(parent)).toEqual([]);
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  });
});
