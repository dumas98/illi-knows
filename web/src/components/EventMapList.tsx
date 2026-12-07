import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { categoryLabel, type EventSummaryDTO, type PlaceDTO } from '@illi-knows/shared';
import { fmtDay, fmtPrice, fmtTime, whereText } from '../lib/format';
import { CampusMap } from './CampusMap';
import { EventCardArt } from './EventCardArt';

function EventRow({ event, n, on, onHover, foot }: { event: EventSummaryDTO; n: number; on: boolean; onHover: (id: string | null) => void; foot?: (e: EventSummaryDTO) => ReactNode }) {
  return (
    <Link
      to={`/events/${event.id}`}
      className={`mrow${on ? ' on' : ''}`}
      onMouseEnter={() => onHover(event.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(event.id)}
      onBlur={() => onHover(null)}
    >
      <span className="mnum" aria-hidden="true">
        {n}
      </span>
      <EventCardArt event={event} compact />
      <div className="hbody">
        <span className="when">
          {fmtDay(event.startsAt)} · {fmtTime(event.startsAt)}
        </span>
        <h3>{event.title}</h3>
        <span className="host">{whereText(event)}</span>
        <span className="foot">
          {foot ? (
            foot(event)
          ) : (
            <>
              <span>
                {/* Show the going count only once someone has RSVP'd. */}
                {event.goingCount > 0 && `${event.goingCount} going · `}
                {fmtPrice(event.price)}
              </span>
              {event.freeFood && <span className="foodtag">Free food</span>}
              <span className="catchip">{categoryLabel(event.category)}</span>
              {event.viewer?.going && <span className="going">{event.viewer.anonymous ? 'Going anonymously' : 'Going'}</span>}
            </>
          )}
        </span>
      </div>
    </Link>
  );
}

/** The window's width over height, rounded so small resizes don't re-fit the map. */
const windowAspect = () => Math.round((window.innerWidth / window.innerHeight) * 100) / 100;

export function EventMapList({
  events,
  places,
  hint,
  foot,
  full = false,
  onFull
}: {
  events: EventSummaryDTO[];
  places: PlaceDTO[];
  hint?: string;
  /** Replaces the row's footer (going count, price, category). */
  foot?: (e: EventSummaryDTO) => ReactNode;
  /** Shows the map full screen. */
  full?: boolean;
  /** Opens or closes full screen; without it the map has no full-screen button. */
  onFull?: (open: boolean) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [winAspect, setWinAspect] = useState(windowAspect);
  const mapBox = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const offMap = events.filter(e => !e.place).length;

  // While full screen: fit the map to the window, stop the page scrolling, and focus the close button.
  useEffect(() => {
    if (!full) return;
    const box = mapBox.current;
    const fit = () => setWinAspect(windowAspect());
    window.addEventListener('resize', fit);
    document.body.style.overflow = 'hidden';
    closeBtn.current?.focus();
    return () => {
      window.removeEventListener('resize', fit);
      document.body.style.overflow = '';
      box?.querySelector<HTMLButtonElement>('.map-expand')?.focus();
    };
  }, [full]);

  // Close full screen with Esc.
  useEffect(() => {
    if (!full || !onFull) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onFull(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full, onFull]);

  const expand = () => {
    setWinAspect(windowAspect());
    onFull?.(true);
  };

  return (
    <div className={full ? 'msplit full' : 'msplit'}>
      <div className="mrows">
        {events.map((e, i) => (
          <EventRow key={e.id} event={e} n={i + 1} on={selected === e.id} onHover={setHover} foot={foot} />
        ))}
      </div>
      <div className="mmap" ref={mapBox} role={full ? 'dialog' : undefined} aria-modal={full || undefined} aria-label={full ? 'Campus map' : undefined}>
        {full && (
          <button ref={closeBtn} type="button" className="btn map-close" onClick={() => onFull?.(false)}>
            <X size={20} aria-hidden="true" /> Close map
          </button>
        )}
        <CampusMap
          places={places}
          events={events}
          selectedId={selected}
          highlightId={hover}
          onSelect={setSelected}
          aspect={full ? winAspect : undefined}
          onExpand={onFull && !full ? expand : undefined}
          numbered={!full}
        />
        <p className="maphint">
          {hint ?? 'Numbers match the list. Select a pin to preview an event.'}
          {offMap > 0 && ` ${offMap} ${offMap === 1 ? 'event isn’t' : 'events aren’t'} on the map yet.`}
        </p>
      </div>
    </div>
  );
}
