import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { categoryLabel, EVENT_STATUS_LABELS, REMINDER_LABELS, REMINDERS, SOURCE_LABELS, type EventDetailDTO, type Reminder } from '@illi-knows/shared';
import { useAuth } from '../auth/context';
import { CampusMap } from '../components/CampusMap';
import { EventArt } from '../components/EventArt';
import { API_URL, ApiError } from '../lib/api';
import { fmtLongDay, fmtMonth, fmtDayNum, fmtPrice, fmtTime, initials, locationSite, whereText } from '../lib/format';
import { useAttendees, useEvent, usePlaces, useRsvp } from '../queries';
import { useToast } from '../toast-context';
import { usePageTitle } from '../lib/usePageTitle';
import { Select } from '../components/Menu';
import { CheckInBox } from '../components/CheckInBox';
import { EventDescription } from '../components/EventDescription';

const ICONS = {
  cal: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  ),
  pin: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  ),
  tag: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12V4h8l10 10-8 8z" />
      <circle cx="7.5" cy="8.5" r="1.5" />
    </svg>
  )
};

const ANON_HINT = 'Anonymous RSVPs count toward the total, but your name stays off the attendee list. The host only sees a number.';

function Attendees({ event }: { event: EventDetailDTO }) {
  const attendees = useAttendees(event.id);
  const { me } = useAuth();
  const shown = attendees.data?.pages.flatMap(page => page.shown) ?? [];
  const more = Math.max(0, event.goingCount - shown.length);
  return (
    <details>
      <summary>
        <h2 style={{ display: 'inline' }}>Attendees ({event.goingCount})</h2>
      </summary>
      <div className="stack" style={{ gap: 12, marginTop: 12 }}>
        {event.goingCount === 0 ? (
          <p className="muted">Nobody has RSVPed yet. Be the first.</p>
        ) : attendees.isPending ? (
          <p role="status">Loading attendees…</p>
        ) : attendees.isLoadingError ? (
          <p role="alert">Couldn&apos;t load attendees. <button type="button" className="btn btn-sm" onClick={() => void attendees.refetch()}>Try again</button></p>
        ) : (
          <>
            {shown.length > 0 && (
              <ul className="attendee-list" role="list">
                {shown.map((attendee, index) => (
                  <li key={attendee.id} className="attendee-list-item">
                    <span className={`face f${index % 5}`} aria-hidden="true">
                      {attendee.initials}
                    </span>
                    <span>{attendee.name}</span>
                  </li>
                ))}
              </ul>
            )}
            {attendees.hasNextPage && (
              <div>
                <button type="button" className="btn btn-sm" disabled={attendees.isFetching} onClick={() => void attendees.fetchNextPage()}>
                  {attendees.isFetchingNextPage ? 'Loading…' : 'Show more attendees'}
                </button>
                {attendees.isFetchNextPageError && <p role="alert">Couldn&apos;t load more attendees. Try again.</p>}
              </div>
            )}
            {!attendees.hasNextPage && more > 0 && (
              <p className="small muted">
                {shown.length ? `and ${more} more` : `${more} going`} <span>(names hidden)</span>
              </p>
            )}
          </>
        )}
        {event.viewer?.going && (
          <p className="small muted">
            {event.viewer.anonymous ? "You're counted anonymously. Other people and the host only see a number." : `You're on this list as ${me?.name ?? 'yourself'}.`}
          </p>
        )}
      </div>
    </details>
  );
}

export function RsvpPanel({ event }: { event: EventDetailDTO }) {
  const { status, requireSignIn } = useAuth();
  const toast = useToast();
  const { update, cancel } = useRsvp(event.id);
  const signedIn = status === 'signed-in';
  const viewer = event.viewer;
  const going = viewer?.going ?? false;
  const [loadedAt] = useState(() => Date.now());
  const ended = Date.parse(event.endsAt) < loadedAt;
  const busy = update.isPending || cancel.isPending;
  const icsUrl = `${API_URL}/api/events/${event.id}/ics`;

  const fail = (err: unknown) => toast(err instanceof Error ? err.message : 'Something went wrong. Try again.');

  const rsvp = (anonymous: boolean) => {
    const run = () =>
      update.mutate(
        { going: true, anonymous, foundVia: 'other' },
        {
          onSuccess: () =>
            toast(anonymous ? `You're going to ${event.title} anonymously` : `You're going to ${event.title}`, {
              label: 'Undo',
              onClick: () => cancel.mutate(undefined, { onError: fail })
            }),
          onError: fail
        }
      );
    if (signedIn) run();
    else requireSignIn(anonymous ? 'Sign in to RSVP anonymously' : 'Sign in to RSVP', run);
  };

  const cancelRsvp = () => {
    const wasAnonymous = viewer?.anonymous ?? false;
    cancel.mutate(undefined, {
      onSuccess: () =>
        toast('RSVP cancelled', {
          label: 'Undo',
          onClick: () => update.mutate({ going: true, anonymous: wasAnonymous }, { onError: fail })
        }),
      onError: fail
    });
  };

  const addToCalendar = () => {
    const run = () => {
      window.location.href = icsUrl;
      update.mutate({ inCalendar: true }, { onSuccess: () => toast('Calendar file downloaded'), onError: fail });
    };
    if (signedIn) run();
    else requireSignIn('Sign in to save it to your calendar', run);
  };

  if (ended) {
    return (
      <>
        <p className="count-big">{event.goingCount} went</p>
        <p className="hint">This event has ended.</p>
      </>
    );
  }

  return (
    <>
      <p className="count-big">
        {/* Invite the first RSVP instead of showing 0 going. */}
        {event.goingCount > 0 ? `${event.goingCount} going` : 'Be the first to go'}
        {going && (
          <>
            {' · '}
            <span className="going">{viewer?.anonymous ? 'Going anonymously' : "You're going"}</span>
          </>
        )}
      </p>
      {going ? (
        <>
          <button className="btn" type="button" disabled={busy} onClick={cancelRsvp}>
            Cancel RSVP
          </button>
          <label className="check">
            <input
              type="checkbox"
              checked={viewer?.anonymous ?? false}
              disabled={busy}
              onChange={e => {
                const anonymous = e.target.checked;
                update.mutate(
                  { anonymous },
                  { onSuccess: () => toast(anonymous ? 'Your RSVP is now anonymous' : 'Your name now shows on the attendee list'), onError: fail }
                );
              }}
            />
            Keep my RSVP anonymous
          </label>
        </>
      ) : (
        <>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => rsvp(false)}>
            RSVP
          </button>
          <button className="btn" type="button" disabled={busy} onClick={() => rsvp(true)}>
            RSVP anonymously
          </button>
          <p className="hint">{ANON_HINT}</p>
        </>
      )}
      <button className="btn" type="button" disabled={busy} onClick={addToCalendar}>
        {viewer?.inCalendar ? 'Download calendar file again' : 'Add to calendar'}
      </button>
      {signedIn ? (
        <div className="field">
          <label htmlFor="remind">Remind me</label>
          <Select
            id="remind"
            value={viewer?.reminder ?? 'none'}
            disabled={busy}
            options={REMINDERS.map(r => ({ value: r, label: REMINDER_LABELS[r] }))}
            onChange={v => {
              const reminder = v as Reminder;
              update.mutate(
                { reminder },
                { onSuccess: () => toast(reminder === 'none' ? 'Reminder removed' : `We'll email you ${REMINDER_LABELS[reminder].toLowerCase()}`), onError: fail }
              );
            }}
          />
        </div>
      ) : (
        <p className="hint">Anyone can browse. Sign in to RSVP, save it to your calendar, or get a reminder.</p>
      )}
    </>
  );
}

export function EventPage() {
  const { id } = useParams();
  const event = useEvent(id);
  usePageTitle(event.data?.title ?? (event.isError ? 'Event not found' : 'Event'));
  const places = usePlaces();
  const [now] = useState(() => Date.now());
  const toast = useToast();

  if (event.isPending) return <div className="skeleton">Loading event…</div>;
  if (event.isError || !event.data) {
    const missing = event.error instanceof ApiError && event.error.status === 404;
    return (
      <section className="panel empty stack">
        <h1>{missing ? 'Event not found' : "Couldn't load this event"}</h1>
        <p className="muted">{missing ? 'It may have been removed, or the link is wrong.' : 'Try again in a moment.'}</p>
        <Link className="btn btn-primary" to="/discover">
          Browse events
        </Link>
      </section>
    );
  }

  const e = event.data;
  const site = locationSite(e);
  const online = e.locationType === 'online';
  const zoomUrl = online && e.viewer?.going ? e.zoomUrl : undefined;
  const copyLink = () => {
    const done = () => toast('Link copied');
    if (navigator.clipboard) navigator.clipboard.writeText(window.location.href).then(done, done);
    else done();
  };

  return (
    <>
      {e.status !== 'published' && (
        <div className="notice" role="note">
          <strong>{EVENT_STATUS_LABELS[e.status]}.</strong> Only you, your organization, and reviewers can see this page until the event is published.
        </div>
      )}
      {e.viewerIsOrganizer && (
        <nav className="orgbar" aria-label="Organizer tools">
          <span className="small strong">You&apos;re running this event</span>
          <span className="row" style={{ gap: 8 }}>
            {Date.parse(e.endsAt) > now && (
              <Link className="btn btn-sm" to={`/organize/${e.id}/edit`}>
                Edit event
              </Link>
            )}
            {Date.parse(e.endsAt) > now && (
              <Link className="btn btn-sm" to={`/organize/${e.id}/checkin`}>
                {e.checkIn.enabled ? 'Check-in screen' : 'Set up check-in'}
              </Link>
            )}
            {e.status === 'published' && (
              <Link className="btn btn-sm" to={`/insights/${e.id}`}>
                Insights
              </Link>
            )}
          </span>
        </nav>
      )}
      <section style={{ gap: 10 }}>
        {/* Return to the last search and filters. */}
        <Link to={`/discover?${sessionStorage.getItem('discoverSearch') ?? ''}`}>Back to events</Link>
        <p className="when">
          {fmtLongDay(e.startsAt)} · {fmtTime(e.startsAt)}
        </p>
        <h1>{e.title}</h1>
        <div className="row" style={{ gap: 12 }}>
          <span className="hostav" aria-hidden="true">
            {initials(e.host.name)}
          </span>
          <span>
            Hosted by <strong>{e.host.name}</strong>
            <br />
            <span className="muted small">
              Found on {SOURCE_LABELS[e.source.kind]}
              {e.source.handle ? `, ${e.source.handle}` : ''}
            </span>
          </span>
        </div>
      </section>
      <div className="ev-layout">
        <div className="stack" style={{ gap: 32 }}>
          <EventArt event={e} className="wide" hidden={false}>
            <span className="catchip">{categoryLabel(e.category)}</span>
            <span className="badge" aria-hidden="true">
              <b>{fmtMonth(e.startsAt)}</b>
              <i>{fmtDayNum(e.startsAt)}</i>
            </span>
          </EventArt>
          <section style={{ gap: 10 }}>
            <h2>Details</h2>
            <EventDescription eventId={e.id} text={e.description || 'The host has not added a description yet.'} html={e.descriptionHtml} />
          </section>
          <Attendees event={e} />
          {!online && (
            <section style={{ gap: 12 }}>
              <h2>Where it is</h2>
              {e.place ? (
                <>
                  <CampusMap places={places.data ?? []} events={[e]} showPopup={false} aspect={16 / 9} minWidth={130} />
                  <p className="maphint">{e.locationText}</p>
                </>
              ) : e.locationType === 'off_campus' && e.locationText ? (
                <p>{e.locationText}</p>
              ) : (
                <p className="muted">
                  {site && e.source.url ? (
                    <>
                      {site} shows this location only to signed-in students.{' '}
                      <a href={e.source.url} target="_blank" rel="noopener noreferrer">
                        See it on {site}
                      </a>
                    </>
                  ) : (
                    <>This event isn&apos;t on the map yet. {e.locationText || 'The host has not shared a location.'}</>
                  )}
                </p>
              )}
            </section>
          )}
        </div>
        <aside className="panel ev-side">
          {zoomUrl ? (
            <a className="btn btn-primary" href={zoomUrl} target="_blank" rel="noopener noreferrer">
              Join on Zoom
            </a>
          ) : online && e.status === 'published' && !e.viewer?.going && Date.parse(e.endsAt) >= now ? (
            <p className="hint">RSVP to get the Zoom link.</p>
          ) : null}
          <div className="fact">
            {ICONS.cal}
            <span>
              {fmtLongDay(e.startsAt)}
              <span>
                {fmtTime(e.startsAt)} to {fmtTime(e.endsAt)}
              </span>
            </span>
          </div>
          <div className="fact">
            {ICONS.pin}
            <span>
              {site && e.source.url ? (
                <a href={e.source.url} target="_blank" rel="noopener noreferrer">
                  {whereText(e)}
                </a>
              ) : (
                whereText(e)
              )}
              <span>{categoryLabel(e.category)}</span>
            </span>
          </div>
          <div className="fact">
            {ICONS.tag}
            <span>
              {fmtPrice(e.price)}
              <span>
                {e.price.isFree ? 'No ticket needed' : e.price.note ?? 'Pay at the door'}
                {e.freeFood && ' · Free food'}
              </span>
            </span>
          </div>
          <hr className="divider" />
          {e.status === 'published' ? <RsvpPanel event={e} /> : <p className="small muted">RSVPs open once the event is published.</p>}
          <CheckInBox event={e} now={now} />
          <button className="btn" type="button" onClick={copyLink}>
            Copy link
          </button>
        </aside>
      </div>
    </>
  );
}
