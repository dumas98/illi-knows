import { Link } from 'react-router-dom';
import { categoryLabel, type EventSummaryDTO } from '@illi-knows/shared';
import { cardImage, catClass, dayKey, fmtDay, fmtDayNum, fmtLongDay, fmtMonth, fmtPrice, fmtTime, relativeDay, whereText } from '../lib/format';
import { EventCardArt } from './EventCardArt';

function EventCard({ event }: { event: EventSummaryDTO }) {
  const sameDay = dayKey(event.startsAt) === dayKey(event.endsAt);
  const hasImage = !!cardImage(event);
  const category = categoryLabel(event.category);
  return (
    <Link className={`hcard ${catClass(event.category)}`} to={`/events/${event.id}`}>
      <EventCardArt event={event}>
        {!hasImage && (
          <>
            <span className="catchip">{category}</span>
            <span className="badge" aria-hidden="true">
              <b>{fmtMonth(event.startsAt)}</b>
              <i>{fmtDayNum(event.startsAt)}</i>
            </span>
          </>
        )}
      </EventCardArt>
      <div className="hbody">
        <span className="when">
          {hasImage && `${fmtDay(event.startsAt)} · `}
          {fmtTime(event.startsAt)}
          {sameDay && ` to ${fmtTime(event.endsAt)}`}
        </span>
        <h3>{event.title}</h3>
        <span className="host">
          {event.host.name} · {whereText(event)}
        </span>
        <span className="foot">
          {/* Show the going count only once someone has RSVP'd. */}
          {event.goingCount > 0 && (
            <>
              <span>{event.goingCount} going</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>{fmtPrice(event.price)}</span>
          {event.freeFood && <span className="foodtag">Free food</span>}
          {hasImage && <span className="catchip">{category}</span>}
          {event.viewer?.going && <span className="going">{event.viewer.anonymous ? 'Going anonymously' : 'Going'}</span>}
        </span>
      </div>
    </Link>
  );
}

/** Events grouped under a heading per campus day. Expects events sorted by start time. */
export function DayList({ events }: { events: EventSummaryDTO[] }) {
  const days = [...new Set(events.map(e => dayKey(e.startsAt)))];
  return (
    <div className="dlist">
      {days.map(d => {
        const list = events.filter(e => dayKey(e.startsAt) === d);
        const first = list[0]!.startsAt;
        const rel = relativeDay(first);
        const long = fmtLongDay(first);
        return (
          <section key={d} className="dgroup" aria-label={long}>
            <h2 className="dhead">
              {rel}
              <span>{rel === long.split(',')[0] ? long.replace(/^\w+, /, '') : long}</span>
            </h2>
            <div className="hlist">
              {list.map(e => (
                <EventCard key={e.id} event={e} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
