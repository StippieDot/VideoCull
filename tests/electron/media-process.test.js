const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');

const { createRunToken, cancelRun, runFfmpeg, __test } = require('../../electron/media-process');
const processor = require('../../electron/processor');

const { runProcess, parseProbeOutput } = __test;
const node = process.execPath;

test('FFmpeg returns raw frames when bounded stdout capture is requested', async () => {
  const stdout = await runFfmpeg([
    '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=32x32',
    '-frames:v', '1', '-pix_fmt', 'gray', '-threads', '1', '-f', 'rawvideo', 'pipe:1',
  ], createRunToken(), { timeoutMs: 10_000, maxStdoutBytes: 1024 });

  assert.ok(Buffer.isBuffer(stdout));
  assert.equal(stdout.length, 1024);
});

describe('frame extraction arguments', () => {
  // Recorded from fluent-ffmpeg 2.1.3 for the command extractFrame used to build, so thumbnails keep
  // the exact same FFmpeg invocation after the wrapper was removed.
  const input = 'C:\\videos\\in.mp4';
  const output = 'C:\\thumbs\\thumb_01.jpg';

  test('default: thread limit on, no hardware acceleration', () => {
    assert.deepEqual(processor.__test.buildFrameArgs(input, 12.5, output, {}), [
      '-ss', '12.5', '-i', input, '-y', '-vframes', '1', '-filter:v', 'scale=320:-1', '-q:v', '5',
      '-threads', '1', output,
    ]);
  });

  test('hardware acceleration goes before the input', () => {
    assert.deepEqual(processor.__test.buildFrameArgs(input, 0, output, { hardwareAccel: true }), [
      '-ss', '0', '-hwaccel', 'auto', '-i', input, '-y', '-vframes', '1', '-filter:v', 'scale=320:-1',
      '-q:v', '5', '-threads', '1', output,
    ]);
  });

  test('thread limit can be turned off', () => {
    assert.deepEqual(
      processor.__test.buildFrameArgs(input, 3, output, { hardwareAccel: true, cpuThreadsLimited: false }),
      ['-ss', '3', '-hwaccel', 'auto', '-i', input, '-y', '-vframes', '1', '-filter:v', 'scale=320:-1',
        '-q:v', '5', output],
    );
  });
});

describe('runProcess', () => {
  test('returns stdout when asked to capture it', async () => {
    const stdout = await runProcess(node, ['-e', 'process.stdout.write("hello")'], createRunToken(), {
      maxStdoutBytes: 1024,
    });
    assert.equal(stdout.toString(), 'hello');
  });

  test('streams stdout of any size to a callback without keeping it', async () => {
    let bytes = 0;
    const stdout = await runProcess(node, ['-e', 'for (let i = 0; i < 64; i++) process.stdout.write(Buffer.alloc(65536, 1))'], createRunToken(), {
      maxStdoutBytes: 1024,
      timeoutMs: 5000,
      onStdout: (chunk) => { bytes += chunk.length; },
    });
    assert.equal(bytes, 64 * 65536);
    assert.equal(stdout.length, 0);
  });

  test('a streaming run that produces nothing for the timeout fails with ETIMEDOUT', async () => {
    await assert.rejects(
      runProcess(node, ['-e', 'process.stdout.write("a"); setTimeout(() => {}, 5000)'], createRunToken(), {
        timeoutMs: 300,
        onStdout: () => {},
      }),
      (error) => error.code === 'ETIMEDOUT',
    );
  });

  test('a promise from the stdout callback holds the output, and the timeout waits meanwhile', async () => {
    // Faked timeout: how long Node takes to start on a busy machine must not count against it.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let chunks = 0;
      let release;
      let onFirstChunk;
      const held = new Promise((resolve) => { release = resolve; });
      const firstChunk = new Promise((resolve) => { onFirstChunk = resolve; });
      const finished = runProcess(node, ['-e', 'for (let i = 0; i < 32; i++) process.stdout.write(Buffer.alloc(65536, 1))'], createRunToken(), {
        timeoutMs: 200,
        onStdout: () => {
          chunks++;
          if (chunks > 1) return undefined;
          onFirstChunk();
          return held;
        },
      });
      await firstChunk;
      // Longer than the timeout: a held stream is paused, not hung.
      await vi.advanceTimersByTimeAsync(500);
      // Real time, in which an unpaused stream would deliver more chunks.
      await sleep(100);
      assert.equal(chunks, 1);
      release();
      await finished;
      assert.ok(chunks > 1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a rejected promise from the stdout callback ends the process with its error', async () => {
    await assert.rejects(
      runProcess(node, ['-e', 'process.stdout.write("a"); setTimeout(() => {}, 5000)'], createRunToken(), {
        onStdout: () => Promise.reject(new Error('Cancelled while paused')),
      }),
      /Cancelled while paused/,
    );
  });

  test('rejects with the exit code and stderr tail', async () => {
    await assert.rejects(
      runProcess(node, ['-e', 'process.stderr.write("broken input"); process.exit(3)'], createRunToken()),
      /exited with code 3\nbroken input/,
    );
  });

  test('bounds stderr while retaining the final diagnostic', async () => {
    await assert.rejects(
      runProcess(node, ['-e', 'process.stderr.write("discarded-prefix" + "x".repeat(64000) + "final diagnostic", () => process.exit(1))'], createRunToken()),
      (error) => error.message.endsWith('final diagnostic')
        && !error.message.includes('discarded-prefix')
        && error.message.length < 16 * 1024 + 100,
    );
  });

  test('cancelling the run kills its running processes', async () => {
    const token = createRunToken();
    const started = Date.now();
    const run = runProcess(node, ['-e', 'setTimeout(() => {}, 60000)'], token);
    assert.equal(token.children.size, 1);

    cancelRun(token);

    await assert.rejects(run, /Cancelled/);
    assert.equal(token.children.size, 0);
    assert.ok(Date.now() - started < 10000);
  });

  test('cancelling one run leaves another run alone', async () => {
    const cancelled = createRunToken();
    const other = createRunToken();
    const cancelledRun = runProcess(node, ['-e', 'setTimeout(() => {}, 60000)'], cancelled);
    const otherRun = runProcess(node, ['-e', 'setTimeout(() => {}, 300)'], other);

    cancelRun(cancelled);

    await assert.rejects(cancelledRun, /Cancelled/);
    await otherRun;
  });

  test('refuses to start once the run is cancelled', async () => {
    const token = createRunToken();
    cancelRun(token);
    await assert.rejects(runProcess(node, ['-e', ''], token), /Cancelled/);
    assert.equal(token.children.size, 0);
  });

  test('kills a process that exceeds its timeout', async () => {
    await assert.rejects(
      runProcess(node, ['-e', 'setTimeout(() => {}, 60000)'], createRunToken(), { timeoutMs: 200 }),
      (error) => error.code === 'ETIMEDOUT' && /timed out after 200 ms/.test(error.message),
    );
  });

  test('kills a process whose output exceeds the limit', async () => {
    await assert.rejects(
      runProcess(node, ['-e', 'process.stdout.write("x".repeat(100000)); setTimeout(() => {}, 60000)'],
        createRunToken(), { maxStdoutBytes: 1000 }),
      /output exceeded 1000 bytes/,
    );
  });

  test('rejects when the binary cannot be started', async () => {
    await assert.rejects(runProcess('Z:\\missing\\ffprobe.exe', [], createRunToken()), /ENOENT/);
  });
});

describe('parseProbeOutput', () => {
  test('keeps format and streams', () => {
    assert.deepEqual(
      parseProbeOutput('{"format":{"duration":"1.5"},"streams":[{"codec_type":"video"}]}'),
      { format: { duration: '1.5' }, streams: [{ codec_type: 'video' }] },
    );
  });

  test('fills in missing sections', () => {
    assert.deepEqual(parseProbeOutput('{}'), { format: {}, streams: [] });
  });

  test('treats malformed JSON as a probe failure', () => {
    assert.throws(() => parseProbeOutput('{"format":'), /malformed JSON/);
    assert.throws(() => parseProbeOutput('null'), /malformed JSON/);
  });
});
