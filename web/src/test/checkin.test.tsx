import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckInStatusDTO, EventDetailDTO, MeDTO } from '@illi-knows/shared';
import { AuthContext, type AuthContextValue } from '../auth/context';
import { CheckInBox } from '../components/CheckInBox';
import { CheckInLanding } from '../pages/CheckInLanding';
import { CheckInScreen } from '../pages/CheckInScreen';
import { ToastProvider } from '../ToastProvider';

const me: MeDTO = {
  id: 'u1',
  name: 'Pat Lee',
  email: 'pat.lee@illinois.edu',
  roles: ['student', 'organizer'],
  preferences: { defaultReminder: 'none', rsvpAnonymously: false, emailReminders: true },
  organizations: []
};
const authFor = (signedIn: boolean, extra: Partial<AuthContextValue> = {}) =>
  ({ status: signedIn ? 'signed-in' : 'guest', me: signedIn ? me : null, firebaseUser: null, error: null, busy: false, dialog: { open: false, title: '' }, openSignIn: vi.fn(), requireSignIn: vi.fn(), ...extra }) as unknown as AuthContextValue;

const NOW = Date.now();
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function event(extra: Partial<EventDetailDTO> = {}): EventDetailDTO {
  return {
    id: 'e1',
    title: 'Battle of the bands',
    category: 'Music',
    startsAt: iso(10),
    endsAt: iso(130),
    place: null,
    locationText: 'Illini Union',
    locationDetail: null,
    host: { name: 'Campus Radio', organizationId: 'org1' },
    price: { isFree: true, amountCents: null, note: null },
    freeFood: false,
    source: { kind: 'organizer', handle: null, url: null },
    goingCount: 40,
    viewer: { going: true, anonymous: false, inCalendar: false, reminder: 'none', checkedIn: false },
    description: '',
    status: 'published',
    publishedAt: iso(-5000),
    checkIn: { enabled: true, opensAt: iso(-20), closesAt: iso(160) },
    viewerIsOrganizer: false,
    ...extra
  };
}

function wrap(ui: React.ReactNode, auth: AuthContextValue, url = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <ToastProvider>
          <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function stub(handler: (url: URL, init?: RequestInit) => unknown) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((u: string, init?: RequestInit) => {
      const url = new URL(u, 'http://x');
      calls.push({ url: url.pathname, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const body = handler(url, init);
      if (body instanceof Response) return Promise.resolve(body);
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    })
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Check-in box on the event page', () => {
  it('is hidden unless the organizer turned check-in on', () => {
    const { container } = wrap(<CheckInBox event={event({ checkIn: { enabled: false, opensAt: iso(-20), closesAt: iso(160) } })} now={NOW} />, authFor(true));
    expect(container.textContent).toBe('');
  });

  it('says when it opens, before the window', () => {
    wrap(<CheckInBox event={event({ checkIn: { enabled: true, opensAt: iso(30), closesAt: iso(200) } })} now={NOW} />, authFor(true));
    expect(screen.getByText(/Opens at/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check in' })).toBeNull();
  });

  it('checks in with the door code and shows the API’s message when it’s wrong', async () => {
    let attempts = 0;
    const calls = stub(() => {
      attempts++;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: { code: 'bad_code', message: 'x', details: { code: ["That code doesn't match. Check the code at the door."] } } }), { status: 400 });
      }
      return event({ viewer: { going: true, anonymous: false, inCalendar: false, reminder: 'none', checkedIn: true } });
    });
    wrap(<CheckInBox event={event()} now={NOW} />, authFor(true));
    fireEvent.change(screen.getByLabelText('Check in at the door'), { target: { value: 'zzzzz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/doesn't match/));
    fireEvent.change(screen.getByLabelText('Check in at the door'), { target: { value: 'k7qpm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(screen.getByText("You're checked in to Battle of the bands")).toBeTruthy());
    expect(calls.at(-1)).toMatchObject({ url: '/api/events/e1/checkin', method: 'POST', body: { code: 'K7QPM' } });
  });

  it('asks guests to sign in first', () => {
    const requireSignIn = vi.fn();
    wrap(<CheckInBox event={event({ viewer: null })} now={NOW} />, authFor(false, { requireSignIn }));
    fireEvent.change(screen.getByLabelText('Check in at the door'), { target: { value: 'K7QPM' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(requireSignIn).toHaveBeenCalledWith('Sign in to check in', expect.any(Function));
  });
});

describe('Organizers on their own event page', () => {
  it('get a link to their check-in screen instead of the code box', () => {
    wrap(<CheckInBox event={event({ viewerIsOrganizer: true })} now={NOW} />, authFor(true));
    expect(screen.getByRole('link', { name: 'Open the check-in screen' }).getAttribute('href')).toBe('/organize/e1/checkin');
    expect(screen.queryByRole('button', { name: 'Check in' })).toBeNull();
  });
});

describe('Scanning the QR code', () => {
  it('checks the student in right away with the token from the link', async () => {
    let checkedIn = false;
    const calls = stub((url, init) => {
      if (init?.method === 'POST') {
        checkedIn = true;
        return event({ viewer: { going: true, anonymous: false, inCalendar: false, reminder: 'none', checkedIn: true } });
      }
      return event({ viewer: { going: false, anonymous: false, inCalendar: false, reminder: 'none', checkedIn } });
    });
    wrap(
      <Routes>
        <Route path="/checkin/:id" element={<CheckInLanding />} />
      </Routes>,
      authFor(true),
      '/checkin/e1?t=abc123token'
    );
    await waitFor(() => expect(screen.getByRole('heading', { name: "You're checked in" })).toBeTruthy());
    expect(calls.filter(c => c.method === 'POST')).toEqual([{ url: '/api/events/e1/checkin', method: 'POST', body: { token: 'abc123token' } }]);
  });
});

describe('Organizer check-in screen', () => {
  const status = (extra: Partial<CheckInStatusDTO> = {}): CheckInStatusDTO => ({
    eventId: 'e1',
    title: 'Battle of the bands',
    enabled: true,
    published: true,
    opensAt: iso(-20),
    closesAt: iso(160),
    open: true,
    code: 'K7QPM',
    qrUrl: 'https://illi-knows.web.app/checkin/e1?t=abc',
    refreshInSeconds: 15,
    checkedIn: 12,
    walkIns: 2,
    going: 40,
    ...extra
  });

  it('shows the QR code, the short code, and live counts', async () => {
    stub(() => status());
    wrap(
      <Routes>
        <Route path="/organize/:id/checkin" element={<CheckInScreen />} />
      </Routes>,
      authFor(true),
      '/organize/e1/checkin'
    );
    await waitFor(() => expect(screen.getByText('K7QPM')).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('img', { name: 'QR code for checking in' }).innerHTML).toContain('<svg'));
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('2 without an RSVP')).toBeTruthy();
    expect((screen.getByLabelText('Check people in at the door') as HTMLInputElement).checked).toBe(true);
  });

  it('lets the organizer turn it on, and open it early', async () => {
    let current = status({ enabled: false, code: null, qrUrl: null, open: false });
    const calls = stub((_url, init) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { enabled?: boolean; openNow?: boolean };
        current = body.openNow ? status() : status({ open: false, qrUrl: null, opensAt: iso(30) });
      }
      return current;
    });
    wrap(
      <Routes>
        <Route path="/organize/:id/checkin" element={<CheckInScreen />} />
      </Routes>,
      authFor(true),
      '/organize/e1/checkin'
    );
    await waitFor(() => expect(screen.getByText('Check-in is off for this event')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Check people in at the door'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open check-in now' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Open check-in now' }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'QR code for checking in' })).toBeTruthy());
    expect(calls.filter(c => c.method === 'PUT').map(c => c.body)).toEqual([{ enabled: true }, { openNow: true }]);
  });
});
