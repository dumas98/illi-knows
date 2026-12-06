import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EventSummaryDTO } from '@illi-knows/shared';
import { catClass } from '../lib/format';
import { useEventArtwork, useImageSource } from '../queries';
import { CategoryArt } from './CategoryArt';

export function EventCardArt({
  event,
  compact = false,
  children
}: {
  event: Pick<EventSummaryDTO, 'id' | 'category' | 'thumbnailVersion'>;
  compact?: boolean;
  children?: ReactNode;
}) {
  const { id, category, thumbnailVersion } = event;
  const artRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(() => typeof IntersectionObserver === 'undefined');
  const thumbnail = useEventArtwork(id, nearViewport ? thumbnailVersion : undefined, 'thumbnail');
  const thumbnailRef = useImageSource(thumbnail.data);

  useEffect(() => {
    const art = artRef.current;
    if (!thumbnailVersion || nearViewport || !art) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: '150px' });
    observer.observe(art);
    return () => observer.disconnect();
  }, [thumbnailVersion, nearViewport]);

  return (
    <div ref={artRef} className={`art event-card-art${compact ? ' sm' : ''} ${thumbnail.data ? 'has-thumbnail' : catClass(category)}`}>
      {thumbnail.data ? <img ref={thumbnailRef} className="event-thumbnail" alt="" /> : <CategoryArt category={category} />}
      {children}
    </div>
  );
}
