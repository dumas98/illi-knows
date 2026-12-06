import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EventSummaryDTO } from '@illi-knows/shared';
import { cardImage, catClass, type CardImageFields } from '../lib/format';
import { useEventArtwork, useImageSource } from '../queries';
import { CategoryArt } from './CategoryArt';

export function EventCardArt({
  event,
  compact = false,
  children
}: {
  event: Pick<EventSummaryDTO, 'id' | 'category'> & CardImageFields;
  compact?: boolean;
  children?: ReactNode;
}) {
  const { id, category } = event;
  const image = cardImage(event);
  const version = image?.version;
  const artRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(() => typeof IntersectionObserver === 'undefined');
  const thumbnail = useEventArtwork(id, nearViewport ? version : undefined, image?.kind ?? 'thumbnail');
  const thumbnailRef = useImageSource(thumbnail.data);

  useEffect(() => {
    const art = artRef.current;
    if (!version || nearViewport || !art) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: '150px' });
    observer.observe(art);
    return () => observer.disconnect();
  }, [version, nearViewport]);

  return (
    <div ref={artRef} className={`art event-card-art${compact ? ' sm' : ''} ${thumbnail.data ? 'has-thumbnail' : catClass(category)}`}>
      {thumbnail.data ? <img ref={thumbnailRef} className="event-thumbnail" alt="" /> : <CategoryArt category={category} />}
      {children}
    </div>
  );
}
