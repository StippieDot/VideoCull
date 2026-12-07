// @vitest-environment jsdom

import { render } from '@testing-library/react';
import { beforeAll, describe, expect, test } from 'vitest';
import VideoCard from '../../../src/components/VideoCard';
import { makeVideo } from '../../helpers/videoFactory';

class IntersectionObserverStub {
  observe() {}
  disconnect() {}
  unobserve() {}
}

describe('VideoCard offline state', () => {
  beforeAll(() => {
    Object.assign(globalThis, { IntersectionObserver: IntersectionObserverStub });
  });

  test('dims offline cards and labels their filename tooltip as offline', () => {
    const away = makeVideo('away', { offline: true });
    const online = makeVideo('online');

    const { container, rerender } = render(<VideoCard video={away} />);
    expect(container.querySelector('.video-card')?.classList.contains('card-offline')).toBe(true);
    expect(container.querySelector('.card-filename')?.getAttribute('title')).toBe('away.mp4 (offline)');

    rerender(<VideoCard video={online} />);
    expect(container.querySelector('.video-card')?.classList.contains('card-offline')).toBe(false);
    expect(container.querySelector('.card-filename')?.getAttribute('title')).toBe('online.mp4');
  });
});
