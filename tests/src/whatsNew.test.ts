import { describe, expect, it } from 'vitest';
import { MAX_HIGHLIGHTS_PER_RELEASE, RELEASES, compareVersions, latestRelease, releasesToShow, type WhatsNewRelease } from '../../src/whats-new';

const release = (version: string, n = 1): WhatsNewRelease => ({
  version,
  highlights: Array.from({ length: n }, (_, i) => ({ icon: 'play', title: `${version}-${i}`, text: 't', action: { label: 'a', settingsTab: 'view' } })),
});

describe('release highlights', () => {
  it('keeps every release to the highlight limit, with non-empty action labels when present, newest first', () => {
    RELEASES.forEach((r) => {
      expect(r.highlights.length).toBeLessThanOrEqual(MAX_HIGHLIGHTS_PER_RELEASE);
      r.highlights.forEach((h) => {
        if (h.action) expect(h.action.label).not.toBe('');
      });
    });
    RELEASES.slice(1).forEach((r, i) => expect(compareVersions(RELEASES[i].version, r.version)).toBeGreaterThan(0));
  });
});

describe('releasesToShow', () => {
  const all = [release('2.8.0'), release('2.7.0'), release('2.6.5', 0), release('2.6.0')];
  it('combines skipped versions and ignores releases without highlights', () => {
    expect(releasesToShow('2.6.0', '2.8.0', all).map((r) => r.version)).toEqual(['2.8.0', '2.7.0']);
  });
  it('shows nothing when up to date or when the app is older than the entry', () => {
    expect(releasesToShow('2.8.0', '2.8.0', all)).toEqual([]);
    expect(releasesToShow('2.6.0', '2.6.9', all)).toEqual([]);
  });
  it('compares numerically', () => {
    expect(compareVersions('2.10.0', '2.9.0')).toBe(1);
  });
  it('latestRelease picks the newest released entry with highlights', () => {
    expect(latestRelease('2.7.5', all).map((r) => r.version)).toEqual(['2.7.0']);
  });
});
