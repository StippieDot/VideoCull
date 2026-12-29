import { useEffect, useRef, useState } from 'react';
import { calcThumbGrid } from '../utils';
import { useT } from '../i18n';
import './ThumbnailStrip.css';

interface ThumbnailStripProps {
  thumbnails: string[];
  osThumbnail?: string | null;
  compact?: boolean;
  /** Makes every frame a button; receives the frame's index. */
  onFrameClick?: (index: number, event: React.MouseEvent) => void;
  frameTitle?: (index: number) => string | undefined;
}

export default function ThumbnailStrip({ thumbnails, osThumbnail, compact = false, onFrameClick, frameTitle }: ThumbnailStripProps) {
  const t = useT();
  if (!thumbnails || thumbnails.length === 0) {
    if (osThumbnail) {
      return (
        <div className={`thumb-strip ${compact ? 'thumb-strip-compact' : ''}`}>
          <img
            className="thumb-img thumb-img-os thumb-img-loaded"
            src={osThumbnail}
            decoding="async"
            draggable={false}
            alt={t('app.osPreview')}
            style={{ gridColumn: 'span 3', gridRow: 'span 2', objectFit: 'cover' }}
          />
        </div>
      );
    }
    return (
      <div className={`thumb-strip thumb-strip-placeholder ${compact ? 'thumb-strip-compact' : ''}`}>
        <div className="thumb-placeholder-pulse" />
      </div>
    );
  }

  const { cols, rows } = calcThumbGrid(thumbnails.length);

  return (
    <div 
      className={`thumb-strip ${compact ? 'thumb-strip-compact' : ''}`}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
    >
      {thumbnails.map((thumb, i) => (
        <FadingThumbImage
          key={thumb}
          src={`thumb://local/${encodeURIComponent(thumb)}`}
          alt={t('app.frameNumber', { index: i + 1 })}
          title={frameTitle?.(i)}
          onClick={onFrameClick ? (event) => onFrameClick(i, event) : undefined}
        />
      ))}
    </div>
  );
}

function FadingThumbImage({ src, alt, title, onClick }: { src: string; alt: string; title?: string; onClick?: (event: React.MouseEvent) => void }) {
  const t = useT();
  const [loaded, setLoaded] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [src]);

  const image = (
    <img
      ref={imageRef}
      className={`thumb-img ${loaded ? 'thumb-img-loaded' : ''}`}
      src={src}
      decoding="async"
      alt={alt}
      draggable={false}
      onLoad={() => setLoaded(true)}
    />
  );
  if (!onClick) return image;
  return (
    <button type="button" className="thumb-frame-btn" onClick={onClick} title={title} aria-label={t('app.playFromFrame', { frame: alt })}>
      {image}
    </button>
  );
}
