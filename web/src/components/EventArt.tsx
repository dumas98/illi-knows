import type { ReactNode } from 'react';
import type { Category } from '@illi-knows/shared';
import { catClass } from '../lib/format';
import { useEventBanner, useImageSource } from '../queries';
import { CategoryArt } from './CategoryArt';

/**
 * The picture at the top of an event card: the organizer's banner if there is one, otherwise the
 * category's pattern with its illustration. Children (the category chip, the date badge) sit on top.
 */
export function EventArt({
  event,
  className = '',
  hidden = true,
  children
}: {
  event: { id: string; category: Category; bannerVersion?: string };
  className?: string;
  /** Hide from screen readers when the card says the same thing in text. */
  hidden?: boolean;
  children?: ReactNode;
}) {
  const banner = useEventBanner(event.id, event.bannerVersion);
  const bannerRef = useImageSource(banner.data);
  return (
    <div className={`art ${className} ${banner.data ? 'has-banner' : catClass(event.category)}`} aria-hidden={hidden || undefined}>
      {banner.data ? <img className="event-banner" ref={bannerRef} alt="" /> : <CategoryArt category={event.category} />}
      {children}
    </div>
  );
}
