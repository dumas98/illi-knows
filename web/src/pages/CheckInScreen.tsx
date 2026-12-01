import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { CHECKIN_OPENS_BEFORE_MINUTES } from '@illi-knows/shared';
import { useAuth } from '../auth/context';
import { fmtDay, fmtTime } from '../lib/format';
import { usePageTitle } from '../lib/usePageTitle';
import { useCheckInSettings, useCheckInStatus } from '../queries';
import { useToast } from '../toast-context';
import { SignInToOrganize } from './Organize';

/** The QR code as SVG markup, drawn in Illini Blue. Regenerated when the link changes. */
function useQrSvg(url: string | null): string | null {
  const [svg, setSvg] = useState<{ url: string; svg: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    void QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#13294B', light: '#FFFFFF' } }).then(s => {
      if (live) setSvg({ url, svg: s });
    });
    return () => {
      live = false;
    };
  }, [url]);
  return url && svg?.url === url ? svg.svg : null;
}

export function CheckInScreen() {
  const { id } = useParams();
  const { status: auth } = useAuth();
  const toast = useToast();
  const status = useCheckInStatus(id);
  const settings = useCheckInSettings(id ?? '');
  const s = status.data;
  const qr = useQrSvg(s?.qrUrl ?? null);
  const [now] = useState(() => Date.now());
  usePageTitle(s ? `Check-in · ${s.title}` : 'Check-in');

  if (auth === 'loading') return <div className="skeleton">Loading…</div>;
  if (auth !== 'signed-in') return <SignInToOrganize title="Check-in" />;
  if (status.isPending) return <div className="skeleton">Loading…</div>;
  if (status.isError || !s) {
    return (
      <section className="panel empty stack" role="alert">
        <h1>Check-in</h1>
        <p className="muted">We couldn&apos;t find that event among yours.</p>
        <Link className="btn btn-primary" to="/organize">
          Back to your events
        </Link>
      </section>
    );
  }

  const change = (body: Parameters<typeof settings.mutate>[0], done: string) =>
    settings.mutate(body, { onSuccess: () => toast(done), onError: err => toast(err instanceof Error ? err.message : 'Something went wrong.') });
  const closed = Date.parse(s.closesAt) < now;

  return (
    <section className="checkin">
      <Link to="/organize">Back to your events</Link>
      <div className="row between" style={{ alignItems: 'flex-end' }}>
        <div className="stack" style={{ gap: 6 }}>
          <p className="kicker">Check-in</p>
          <h1>{s.title}</h1>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            checked={s.enabled}
            disabled={settings.isPending || closed}
            onChange={e => change({ enabled: e.target.checked }, e.target.checked ? 'Check-in is on' : 'Check-in is off')}
          />
          <span aria-hidden="true" />
          Check people in at the door
        </label>
      </div>

      {!s.enabled ? (
        <div className="panel stack">
          <h2>Check-in is off for this event</h2>
          <p className="muted">
            Turn it on to show a QR code and a short code at the entrance. Students scan it or type the code, and you see who showed up in Insights. Nothing changes for
            people who RSVPed.
          </p>
        </div>
      ) : !s.published ? (
        <div className="notice" role="note">
          Check-in is on. The QR code and code start working once a reviewer publishes the event.
        </div>
      ) : (
        <div className="cgrid">
          <div className="panel cqr">
            {s.open && qr ? (
              <>
                {/* Generated locally by the qrcode library from our own link. */}
                <div className="qr" role="img" aria-label="QR code for checking in" dangerouslySetInnerHTML={{ __html: qr }} />
                <p className="small muted">Scan with your phone camera. The code changes every minute, so a photo of it won&apos;t work later.</p>
              </>
            ) : closed ? (
              <p className="muted">Check-in has closed.</p>
            ) : (
              <div className="stack" style={{ alignItems: 'center', textAlign: 'center' }}>
                <h2>Opens at {fmtTime(s.opensAt)}</h2>
                <p className="muted">
                  {fmtDay(s.opensAt)}, {CHECKIN_OPENS_BEFORE_MINUTES} minutes before the start. Doors open early?
                </p>
                <button className="btn btn-primary" type="button" disabled={settings.isPending} onClick={() => change({ openNow: true }, 'Check-in is open')}>
                  Open check-in now
                </button>
              </div>
            )}
          </div>
          <div className="stack" style={{ gap: 16 }}>
            <div className="panel">
              <span className="small muted">Or type this code on the event page</span>
              <span className="ccode" aria-label={`Code: ${s.code?.split('').join(' ')}`}>
                {s.code}
              </span>
              <button className="linkbtn dark small" type="button" disabled={settings.isPending} onClick={() => change({ newCode: true }, 'New code made')}>
                Make a new code
              </button>
            </div>
            <div className="tiles ctiles" aria-live="polite">
              <div className="tile">
                <span className="lab">Checked in</span>
                <span className="num">{s.checkedIn}</span>
                <span className="sub">{s.walkIns > 0 ? `${s.walkIns} without an RSVP` : 'Updates every few seconds'}</span>
              </div>
              <div className="tile">
                <span className="lab">RSVPed</span>
                <span className="num">{s.going}</span>
                <span className="sub">{s.going > 0 ? `${Math.round((Math.min(s.checkedIn, s.going) / s.going) * 100)}% here so far` : 'No RSVPs yet'}</span>
              </div>
            </div>
            <p className="small muted">
              Open {fmtTime(s.opensAt)} to {fmtTime(s.closesAt)}. Anonymous RSVPs are counted but never named here.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
