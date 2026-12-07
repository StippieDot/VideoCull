const fs = require('fs/promises');
const path = require('path');

// Checks whether a folder's modified time changes when a file in it is added, renamed or removed.
// Run it once per drive type (local SSD/HDD, USB, network share, cloud mount): the persistent
// library only skips unchanged folders on drives where all three steps report "changed".

const STEPS = [
  { name: 'add', run: (dir) => fs.writeFile(path.join(dir, 'probe-a.mp4'), 'probe') },
  { name: 'rename', run: (dir) => fs.rename(path.join(dir, 'probe-a.mp4'), path.join(dir, 'probe-b.mp4')) },
  { name: 'remove', run: (dir) => fs.unlink(path.join(dir, 'probe-b.mp4')) },
];

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const mtimeMs = async (dir) => (await fs.stat(dir)).mtimeMs;

/**
 * @param {string} parentDir folder on the drive to test; a probe folder is created inside it and removed after
 * @param {{ waitMs?: number }} [options] waitMs: pause before each step (covers FAT's 2 s time resolution)
 *   and before the late re-check (covers mounts that update times lazily)
 * @returns {Promise<Array<{ step: string, changedAtOnce: boolean, changedLater: boolean }>>}
 */
async function runProbe(parentDir, { waitMs = 2500 } = {}) {
  const probeDir = await fs.mkdtemp(path.join(parentDir, 'videocull-mtime-probe-'));
  const results = [];
  try {
    for (const step of STEPS) {
      await sleep(waitMs);
      const before = await mtimeMs(probeDir);
      await step.run(probeDir);
      const atOnce = await mtimeMs(probeDir);
      await sleep(waitMs);
      const later = await mtimeMs(probeDir);
      results.push({ step: step.name, changedAtOnce: atOnce !== before, changedLater: later !== before });
    }
  } finally {
    await fs.rm(probeDir, { recursive: true, force: true });
  }
  return results;
}

async function main() {
  const [folder, waitArg] = process.argv.slice(2);
  if (!folder) {
    console.error('Usage: node scripts/folder-mtime-check.js <folder on the drive to test> [wait ms, default 2500]');
    process.exitCode = 1;
    return;
  }
  const results = await runProbe(path.resolve(folder), { waitMs: Number(waitArg) || undefined });
  console.table(results);
  const reliable = results.every((result) => result.changedAtOnce);
  console.log(reliable
    ? 'Reliable: the folder time changed at once for every step.'
    : 'Not reliable: at least one step did not change the folder time at once.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { runProbe };
