import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { EventDetailDTO } from '@illi-knows/shared';
import { useAuth } from '../auth/context';
import { ApiError } from '../lib/api';
import { fmtTime } from '../lib/format';
import { useCheckIn } from '../queries';
import { useToast } from '../toast-context';

/** On the event page: check in with the code at the door. Only shown when the organizer turned check-in on. */
export function CheckInBox({ event, now }: { event: EventDetailDTO; now: number }) {
  const { status, requireSignIn } = useAuth();
  const toast = useToast();
  const checkIn = useCheckIn(event.id);
  const inputId = useId();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  if (!event.checkIn.enabled || event.status !== 'published') return null;
  // Organizers run check-in from their screen; the box is for the people arriving.
  if (event.viewerIsOrganizer) {
    return (
      <div className="cbox">
        <strong>Check-in is on</strong>
        <span className="small muted">Show the QR code and short code at the entrance from your check-in screen.</span>
        <Link className="btn btn-primary" to={`/organize/${event.id}/checkin`}>
          Open the check-in screen
        </Link>
      </div>
    );
  }
  const opens = Date.parse(event.checkIn.opensAt);
  const closes = Date.parse(event.checkIn.closesAt);
  if (now > closes && !event.viewer?.checkedIn) return null;

  if (event.viewer?.checkedIn) {
    return (
      <div className="cbox done" role="status">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M3.5 9.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        You&apos;re checked in
      </div>
    );
  }
  if (now < opens) {
    return (
      <div className="cbox">
        <strong>Check-in at the door</strong>
        <span className="small muted">Opens at {fmtTime(event.checkIn.opensAt)}. Scan the QR code at the entrance or type the code shown there.</span>
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return setError('Enter the code shown at the door.');
    const run = () =>
      checkIn.mutate(
        { code },
        {
          onSuccess: () => {
            setCode('');
            setError('');
            toast(`You're checked in to ${event.title}`);
          },
          onError: err => setError(err instanceof ApiError ? (err.fields.code?.[0] ?? err.message) : 'Something went wrong. Try again.')
        }
      );
    if (status === 'signed-in') run();
    else requireSignIn('Sign in to check in', run);
  };

  return (
    <form className="cbox" onSubmit={submit} noValidate>
      <label htmlFor={inputId}>
        <strong>Check in at the door</strong>
      </label>
      <span className="small muted">Scan the QR code at the entrance, or type the code shown there.</span>
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <input
          id={inputId}
          type="text"
          className="codeinput"
          value={code}
          maxLength={8}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="Code at the door"
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${inputId}-err` : undefined}
          onChange={e => setCode(e.target.value.toUpperCase())}
        />
        <button className="btn btn-primary" type="submit" disabled={checkIn.isPending}>
          Check in
        </button>
      </div>
      {error && (
        <span className="err" id={`${inputId}-err`} role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
