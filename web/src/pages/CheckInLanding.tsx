import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { CheckInBox } from '../components/CheckInBox';
import { ApiError } from '../lib/api';
import { usePageTitle } from '../lib/usePageTitle';
import { useCheckIn, useEvent } from '../queries';

/** Where the QR code at the door leads. Checks the student in as soon as they're signed in. */
export function CheckInLanding() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const token = params.get('t') ?? '';
  const { status, openSignIn } = useAuth();
  const event = useEvent(id);
  const checkIn = useCheckIn(id);
  const tried = useRef(false);
  const [now] = useState(() => Date.now());
  usePageTitle('Check in');

  useEffect(() => {
    if (status !== 'signed-in' || !token || tried.current || !event.data) return;
    if (event.data.viewer?.checkedIn) return;
    tried.current = true;
    checkIn.mutate({ token });
  }, [status, token, event.data, checkIn]);

  const e = event.data;
  const done = !!e?.viewer?.checkedIn;
  const failed = checkIn.error instanceof ApiError ? checkIn.error.message : checkIn.isError ? 'Something went wrong. Try again.' : null;

  return (
    <section className="narrow stack" style={{ gap: 18 }}>
      <p className="kicker">Check in</p>
      <h1>{e?.title ?? 'Checking you in…'}</h1>
      {status === 'loading' || event.isPending ? (
        <div className="skeleton">Loading…</div>
      ) : event.isError || !e ? (
        <div className="panel empty stack" role="alert">
          <h2>We couldn&apos;t find this event</h2>
          <Link className="btn btn-primary" to="/discover">
            Browse events
          </Link>
        </div>
      ) : status !== 'signed-in' ? (
        <div className="panel stack">
          <p>Sign in with your Illinois account to check in. It only takes a moment, and you&apos;ll come right back here.</p>
          <button className="btn btn-primary" type="button" onClick={() => openSignIn('Sign in to check in')}>
            Sign in
          </button>
        </div>
      ) : done ? (
        <div className="panel stack cdone" role="status">
          <h2>You&apos;re checked in</h2>
          <p className="muted">Enjoy the event. It counts toward your planner.</p>
          <Link className="btn" to={`/events/${e.id}`}>
            Open the event page
          </Link>
        </div>
      ) : checkIn.isPending ? (
        <div className="skeleton">Checking you in…</div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {failed && (
            <p className="notice notice-bad" role="alert">
              {failed}
            </p>
          )}
          <CheckInBox event={e} now={now} />
          <Link to={`/events/${e.id}`}>Open the event page</Link>
        </div>
      )}
    </section>
  );
}
