import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EventSummaryDTO } from '@illi-knows/shared';
import { catClass } from '../lib/format';
import { useEventBanner, useImageSource } from '../queries';

export function EventCardArt({
  event,
  compact = false,
  children
}: {
  event: Pick<EventSummaryDTO, 'id' | 'category' | 'bannerVersion'>;
  compact?: boolean;
  children?: ReactNode;
}) {
  const { id, category, bannerVersion } = event;
  const artRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(() => typeof IntersectionObserver === 'undefined');
  const banner = useEventBanner(id, nearViewport ? bannerVersion : undefined);
  const bannerRef = useImageSource(banner.data);

  useEffect(() => {
    const art = artRef.current;
    if (!bannerVersion || nearViewport || !art) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: '150px' });
    observer.observe(art);
    return () => observer.disconnect();
  }, [bannerVersion, nearViewport]);

  return (
    <div ref={artRef} className={`art${compact ? ' sm' : ''} ${banner.data ? 'has-banner' : catClass(category)}`}>
      {banner.data && <img ref={bannerRef} className="event-banner" alt="" />}
      {children}
    </div>
  );
}
