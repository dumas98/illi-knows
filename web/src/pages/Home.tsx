import { Link, useNavigate } from 'react-router-dom';
import { CATEGORIES, CATEGORY_LABELS } from '@illi-knows/shared';
import { useAuth } from '../auth/context';
import { SignInForm } from '../auth/SignInForm';
import { EventMapList } from '../components/EventMapList';
import { LoadState } from '../components/LoadState';
import { catClass, dayKey, fmtLongDay } from '../lib/format';
import { CategoryArt } from '../components/CategoryArt';
import { useAllEvents, usePlaces } from '../queries';
import { usePageTitle } from '../lib/usePageTitle';

const WEEK_MS = 7 * 86_400_000;
const PREVIEW = 12;

export function Home() {
  usePageTitle(null);
  const { status, me, openSignIn, requireSignIn } = useAuth();
  const navigate = useNavigate();
  const places = usePlaces();
  // Every upcoming event (up to 500), so the counts are real now that the feeds bring hundreds.
  const upcoming = useAllEvents({});

  const now = new Date();
  const all = upcoming.data?.items ?? [];
  const week = all.filter(e => Date.parse(e.startsAt) < now.getTime() + WEEK_MS);
  // The map preview shows the next dozen, preferring events with a place so there are pins to show.
  const preview = [...week.filter(e => e.place), ...week.filter(e => !e.place)]
    .slice(0, PREVIEW)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const today = all.filter(e => dayKey(e.startsAt) === dayKey(now)).length;
  const signedIn = status === 'signed-in' && me;

  return (
    <>
      <section className="lhero bleed">
        <div className="stack" style={{ gap: 22 }}>
          <p className="kicker">{signedIn ? `Hi ${signedIn.name} · ${fmtLongDay(now)}` : `Illi-Knows · ${fmtLongDay(now)}`}</p>
          <h1>
            {signedIn ? (
              <>
                Your week, <span className="fly">sorted</span>
              </>
            ) : (
              <>
                Know what&apos;s on before it&apos;s <span className="fly">over</span>
              </>
            )}
          </h1>
          <p className="lede">
            Club nights, career fairs, free food, and everything in between, from event boards, club Instagram accounts, and word of mouth.
            {signedIn ? '' : ' Browse all of it, no account needed.'}
          </p>
          <div className="row">
            <Link className="btn btn-primary" to="/discover">
              Browse events
            </Link>
            <Link className="btn btn-light" to="/discover?view=map">
              Open the map
            </Link>
          </div>
          <div className="lstats">
            <div>
              <b>{upcoming.data ? week.length : '–'}</b>
              <span>events in the next 7 days</span>
            </div>
            <div>
              <b>{upcoming.data ? today : '–'}</b>
              <span>still happening today</span>
            </div>
            <div>
              <b>3</b>
              <span>sources, each listing checked</span>
            </div>
          </div>
        </div>
        {signedIn ? (
          <div className="sicard">
            <h2>Welcome back</h2>
            <p className="small muted">Signed in as {me.email}.</p>
            <div className="row">
              <Link className="btn btn-primary" to="/discover">
                Find something for tonight
              </Link>
              <Link className="btn" to="/planner">
                Open your planner
              </Link>
            </div>
          </div>
        ) : (
          <div className="sicard" id="signin">
            <h2>Sign in</h2>
            <p className="small muted">RSVP, get reminders, and keep a planner. You don&apos;t need an account to look around.</p>
            {status === 'loading' ? <p className="small muted">Checking your sign-in…</p> : <SignInForm idPrefix="hero" />}
          </div>
        )}
      </section>

      <section>
        <div className="row between" style={{ alignItems: 'flex-end' }}>
          <div className="stack" style={{ gap: 4 }}>
            <h2>This week around campus</h2>
            <p className="muted">Select a pin to preview an event, or open one from the list.</p>
          </div>
          <Link className="btn" to="/discover?view=map">
            Open the full map
          </Link>
        </div>
        <LoadState query={upcoming} empty={week.length === 0} emptyText="Nothing is listed for the next seven days yet. Check back soon.">
          <EventMapList events={preview} places={places.data ?? []} />
          {week.length > preview.length && (
            <p className="row center loadmore">
              <Link className="btn" to="/discover">
                Browse all {all.length} upcoming events
              </Link>
            </p>
          )}
        </LoadState>
      </section>

      <section>
        <h2>Browse by category</h2>
        <div className="catgrid">
          {CATEGORIES.map(c => {
            const n = all.filter(e => e.category === c).length;
            return (
              <button key={c} type="button" className={`cattile ${catClass(c)}`} onClick={() => navigate(`/discover?category=${c}`)}>
                <span className="art" aria-hidden="true">
                  <CategoryArt category={c} />
                </span>
                <span>
                  <strong>{CATEGORY_LABELS[c]}</strong>
                  <br />
                  {/* Show a dash while events load, like the hero counts. */}
                  <span>
                    {upcoming.data ? n : '–'} upcoming {n === 1 ? 'event' : 'events'}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {signedIn && (
        <section className="band">
          <div className="stack" style={{ gap: 6 }}>
            <h2>Running an event?</h2>
            <p>Post it once, track RSVPs, and see how people found it.</p>
          </div>
          <Link className="btn btn-primary" to={me.roles.includes('organizer') ? '/organize' : '/organize/new'}>
            {me.roles.includes('organizer') ? 'Manage your events' : 'Post an event'}
          </Link>
        </section>
      )}

      {!signedIn && (
        <section className="lband bleed">
          <div className="stack" style={{ gap: 8 }}>
            <h2>Sign in and it remembers for you</h2>
            <p>Browsing stays open to everyone. An account adds the parts that follow you around campus.</p>
            <button className="btn btn-blue" type="button" style={{ alignSelf: 'flex-start', marginTop: 8 }} onClick={() => openSignIn()}>
              Sign in
            </button>
          </div>
          <div className="perks">
            <div>
              <span className="pnum">1</span>
              <h3>RSVP in one tap</h3>
              <p className="small">Hosts know you&apos;re coming, and the event lands in your planner. You can also RSVP anonymously.</p>
            </div>
            <div>
              <span className="pnum">2</span>
              <h3>Reminders that show up</h3>
              <p className="small">An email an hour, a day, or a week before it starts.</p>
            </div>
            <div>
              <span className="pnum">3</span>
              <h3>Post your own events</h3>
              <p className="small">
                Organizers sign in here too, then track RSVPs and check-ins.{' '}
                <button className="linkbtn dark" type="button" onClick={() => requireSignIn('Sign in to post an event', () => navigate('/organize/new'))}>
                  Post an event
                </button>
              </p>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
