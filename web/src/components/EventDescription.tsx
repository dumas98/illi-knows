import { useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../auth/context';
import { loadDescriptionImage } from '../lib/api';

export function EventDescription({ eventId, text, html }: { eventId: string; text: string; html?: string }) {
  const container = useRef<HTMLDivElement>(null);
  const viewerId = useAuth().me?.id;
  const markup = useMemo(() => html ? { __html: html } : undefined, [html]);

  useEffect(() => {
    if (!container.current || !html) return;
    const images = Array.from(container.current.querySelectorAll<HTMLImageElement>('img[data-image-id]'));
    if (!images.length) return;
    const abort = new AbortController();
    const sources = new Map<HTMLImageElement, string>();
    const load = async (image: HTMLImageElement) => {
      const id = image.dataset.imageId;
      if (!id) return;
      try {
        const blob = await loadDescriptionImage(eventId, id, abort.signal);
        if (abort.signal.aborted) return;
        const source = URL.createObjectURL(blob);
        sources.set(image, source);
        delete image.dataset.imageUnavailable;
        image.src = source;
      } catch {
        if (!abort.signal.aborted) image.dataset.imageUnavailable = 'true';
      }
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer?.unobserve(entry.target);
        void load(entry.target as HTMLImageElement);
      }
    }, { rootMargin: '100px' });
    for (const image of images) {
      if (observer) observer.observe(image);
      else void load(image);
    }
    return () => {
      abort.abort();
      observer?.disconnect();
      for (const [image, source] of sources) {
        image.removeAttribute('src');
        URL.revokeObjectURL(source);
      }
    };
  }, [eventId, html, viewerId]);

  // Only the separate HTML field, sanitized by the API, is treated as markup.
  if (markup) return <div className="event-description" ref={container} dangerouslySetInnerHTML={markup} />;
  return <div className="event-description description-plain">{text}</div>;
}
