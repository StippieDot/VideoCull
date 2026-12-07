const { createPlaybackActivity } = require('../../electron/playback-activity');

describe('playback-activity', () => {
  it('waits while the drive was read from recently and resumes once it is quiet', async () => {
    let clock = 0;
    const activity = createPlaybackActivity({ now: () => clock, sleep: async (ms) => { clock += ms; }, quietMs: 1000, pollMs: 100 });
    activity.noteRead('P:');
    expect(activity.isBusy('P:')).toBe(true);
    expect(activity.isBusy('F:')).toBe(false);
    await activity.waitUntilQuiet('P:');
    expect(clock).toBe(1000);
    expect(activity.isBusy('P:')).toBe(false);
  });

  it('stops waiting when the check is cancelled', async () => {
    const activity = createPlaybackActivity({ now: () => 0, sleep: async () => {} });
    activity.noteRead('P:');
    await expect(activity.waitUntilQuiet('P:', () => { throw new Error('superseded'); })).rejects.toThrow('superseded');
  });
});
