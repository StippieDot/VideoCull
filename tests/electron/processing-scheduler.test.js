const { createProcessingScheduler } = require('../../electron/processing-scheduler');

/** A work function whose items finish only when the test says so. */
function controlledWork() {
  const started = [];
  const finishers = new Map();
  return {
    started,
    work: (item) => new Promise((resolve, reject) => {
      started.push(item);
      finishers.set(item, { resolve, reject });
    }),
    finish: (item) => finishers.get(item).resolve(),
    fail: (item, error) => finishers.get(item).reject(error),
  };
}

const flush = () => new Promise((resolve) => { setImmediate(resolve); });
const byPrefix = (caps) => (filePath) => {
  const key = filePath.split('/')[0];
  return { key, cap: caps[key] ?? Infinity };
};

describe('processing scheduler', () => {
  test('a cap of 1 runs one item at a time across all pipelines, each exactly once', async () => {
    const scheduler = createProcessingScheduler();
    const thumbs = controlledWork();
    const meta = controlledWork();
    const a = scheduler.runQueue(['ssd/t1', 'ssd/t2'], { getPath: (p) => p, work: thumbs.work, cap: 1 });
    const b = scheduler.runQueue(['ssd/m1'], { getPath: (p) => p, work: meta.work });
    await flush();
    expect([...thumbs.started, ...meta.started]).toEqual(['ssd/t1']);

    thumbs.finish('ssd/t1');
    await flush();
    // Fair between pipelines: the metadata queue gets the next slot.
    expect(meta.started).toEqual(['ssd/m1']);
    expect(thumbs.started).toEqual(['ssd/t1']);
    meta.finish('ssd/m1');
    await flush();
    thumbs.finish('ssd/t2');
    await Promise.all([a, b]);
    expect(thumbs.started).toEqual(['ssd/t1', 'ssd/t2']);
  });

  test('queued hard disk items do not hold slots, so solid state work proceeds', async () => {
    const scheduler = createProcessingScheduler({ deviceOf: byPrefix({ hdd: 1 }) });
    const run = controlledWork();
    const done = scheduler.runQueue(['hdd/1', 'hdd/2', 'hdd/3', 'ssd/1', 'ssd/2'], { getPath: (p) => p, work: run.work, cap: 3 });
    await flush();
    expect(run.started).toEqual(['hdd/1', 'ssd/1', 'ssd/2']);
    expect(scheduler.stats().byDevice).toEqual({ hdd: 1, ssd: 2 });

    run.finish('hdd/1');
    await flush();
    expect(run.started).toContain('hdd/2');
    for (const item of ['ssd/1', 'ssd/2', 'hdd/2']) run.finish(item);
    await flush();
    run.finish('hdd/3');
    await done;
  });

  test('playing a video holds new items on its device only', async () => {
    let playing = true;
    const scheduler = createProcessingScheduler({ deviceOf: byPrefix({}), isHeld: (p) => playing && p.startsWith('usb/'), holdRecheckMs: 5 });
    const run = controlledWork();
    const done = scheduler.runQueue(['usb/1', 'ssd/1'], { getPath: (p) => p, work: run.work, cap: 4 });
    await flush();
    expect(run.started).toEqual(['ssd/1']);

    playing = false;
    await vi.waitFor(() => expect(run.started).toEqual(['ssd/1', 'usb/1']));
    run.finish('ssd/1');
    run.finish('usb/1');
    await done;
  });

  test('a drive that cannot take work is checked once per pass, not once per queued file', async () => {
    const isHeld = vi.fn((p) => p.startsWith('F:'));
    const scheduler = createProcessingScheduler({ deviceOf: byPrefix({}), isHeld, holdRecheckMs: 60_000 });
    const run = controlledWork();
    let cancelled = false;
    const done = scheduler.runQueue(['F:/1', 'F:/2', 'F:/3', 'G:/1'], { getPath: (p) => p, work: run.work, isCancelled: () => cancelled, cap: 1 });
    await flush();
    expect(run.started).toEqual(['G:/1']);
    expect(isHeld.mock.calls).toEqual([['F:/1'], ['G:/1']]);

    cancelled = true;
    run.finish('G:/1');
    await done;
  });

  test('nothing starts while paused; cancelling while paused drops the queue; resume starts each item once', async () => {
    let paused = true;
    let cancelled = false;
    const scheduler = createProcessingScheduler({ isPaused: () => paused });
    const first = controlledWork();
    const firstDone = scheduler.runQueue(['a', 'b'], { getPath: (p) => p, work: first.work, isCancelled: () => cancelled, cap: 2 });
    await flush();
    expect(first.started).toEqual([]);

    cancelled = true;
    scheduler.wake();
    await firstDone;
    expect(first.started).toEqual([]);

    const second = controlledWork();
    const secondDone = scheduler.runQueue(['c', 'd'], { getPath: (p) => p, work: second.work });
    paused = false;
    scheduler.wake();
    scheduler.wake();
    await flush();
    expect(second.started).toEqual(['c', 'd']);
    second.finish('c');
    second.finish('d');
    await secondDone;
  });

  test('a slot stays taken until the work has finished, not when cancel is asked', async () => {
    let cancelled = false;
    const scheduler = createProcessingScheduler();
    const run = controlledWork();
    const done = scheduler.runQueue(['a', 'b'], { getPath: (p) => p, work: run.work, isCancelled: () => cancelled, cap: 1 });
    await flush();
    cancelled = true;
    scheduler.wake();
    await flush();
    expect(scheduler.stats().active).toBe(1);

    const other = controlledWork();
    const otherDone = scheduler.runQueue(['x'], { getPath: (p) => p, work: other.work });
    await flush();
    expect(other.started).toEqual([]);

    run.finish('a'); // the process has exited
    await done;
    await flush();
    expect(other.started).toEqual(['x']);
    expect(run.started).toEqual(['a']);
    other.finish('x');
    await otherDone;
  });

  test('a failing item stops its queue and reports the error once the running items are done', async () => {
    const scheduler = createProcessingScheduler();
    const run = controlledWork();
    const done = scheduler.runQueue(['a', 'b', 'c'], { getPath: (p) => p, work: run.work, cap: 2 });
    await flush();
    run.fail('a', new Error('boom'));
    await flush();
    expect(run.started).toEqual(['a', 'b']);
    run.finish('b');
    await expect(done).rejects.toThrow('boom');
  });

  test('acquire gives one slot until released, and null when cancelled while waiting', async () => {
    const scheduler = createProcessingScheduler();
    const run = controlledWork();
    const queue = scheduler.runQueue(['a'], { getPath: (p) => p, work: run.work, cap: 1 });
    await flush();

    let cancelled = false;
    const waiting = scheduler.acquire('b', () => cancelled);
    cancelled = true;
    scheduler.wake();
    await expect(waiting).resolves.toBeNull();

    run.finish('a');
    await queue;
    const release = await scheduler.acquire('c');
    expect(scheduler.stats().active).toBe(1);
    release();
    release();
    await flush();
    expect(scheduler.stats().active).toBe(0);
  });
});

describe('storage devices', () => {
  const { createStorageDevices, parseWindowsDiskList } = require('../../electron/storage-devices');

  test('parses drive letters, disks and media types, skipping noise', () => {
    const drives = parseWindowsDiskList('D|0|SSD\r\nc|1|HDD\nE|2|Unspecified\n|3|SSD\nwarning text\n');
    expect(Object.fromEntries(drives)).toEqual({
      D: { disk: '0', kind: 'ssd' },
      C: { disk: '1', kind: 'hdd' },
      E: { disk: '2', kind: 'unknown' },
    });
  });

  test('partitions on one hard disk share a capped key; unknown drives and shares add no cap', async () => {
    const devices = createStorageDevices({ platform: 'win32', query: async () => 'D|3|HDD\nE|3|HDD\nF|4|SSD', hddCap: 2 });
    expect(devices.deviceOf('D:\\Videos\\a.mp4')).toEqual({ key: 'D:\\', cap: Infinity });
    await devices.start();
    expect(devices.deviceOf('D:\\Videos\\a.mp4')).toEqual({ key: 'disk:3', cap: 2 });
    expect(devices.deviceOf('e:\\b.mp4')).toEqual({ key: 'disk:3', cap: 2 });
    expect(devices.deviceOf('F:\\c.mp4')).toEqual({ key: 'disk:4', cap: Infinity });
    expect(devices.deviceOf('\\\\nas\\share\\d.mp4')).toEqual({ key: '\\\\NAS\\SHARE\\', cap: Infinity });
  });

  test('a failed or skipped classification leaves every drive unknown', async () => {
    const failing = createStorageDevices({ platform: 'win32', query: async () => { throw new Error('no powershell'); } });
    await expect(failing.start()).resolves.toBeUndefined();
    expect(failing.deviceOf('D:\\a.mp4').cap).toBe(Infinity);
    const query = vi.fn();
    await createStorageDevices({ platform: 'linux', query }).start();
    expect(query).not.toHaveBeenCalled();
  });
});
