import type { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CheckInStatusDTO, EventDetailDTO, InsightsDTO, OrganizerEventDTO } from '@illi-knows/shared';
import { Event, Organization, Rsvp, User } from '../src/models/index.js';
import { seedDatabase } from '../src/seed/seed.js';
import { qrToken, validToken } from '../src/services/checkin.js';
import { auth, startDb, stopDb, testApp } from './setup.js';

let mem: MongoMemoryServer;
const app = testApp();
const DAY = 86_400_000;
let eventId: string;

const status = async () => (await request(app).get(`/api/organizer/events/${eventId}/checkin`).set(auth('organizer'))).body as CheckInStatusDTO;
const settings = (body: object) => request(app).put(`/api/organizer/events/${eventId}/checkin`).set(auth('organizer')).send(body);
const checkIn = (body: object, who: 'student' | 'admin' = 'student') => request(app).post(`/api/events/${eventId}/checkin`).set(auth(who)).send(body);

beforeAll(async () => {
  mem = await startDb();
  await seedDatabase({ fakeUsers: 30 });
  for (const who of ['organizer', 'student', 'admin'] as const) await request(app).get('/api/me').set(auth(who));
  const tess = await User.findOne({ email: 'tess.ng@illinois.edu' });
  await Organization.updateOne({ slug: 'campus-radio' }, { $push: { members: { user: tess!._id, role: 'editor' } } });
  const e = await Event.findOne({ 'host.name': 'Campus Radio', status: 'published', startsAt: { $gt: new Date(Date.now() + DAY) } }).lean();
  eventId = String(e!._id);
  await Rsvp.deleteMany({ event: e!._id, user: { $in: await User.find({ email: /@illinois\.edu$/ }).distinct('_id') } });
});

afterAll(async () => {
  await stopDb(mem);
});

describe('Turning check-in on', () => {
  it('is off for a new event until the organizer turns it on', async () => {
    const res = await request(app)
      .post('/api/organizer/events')
      .set(auth('organizer'))
      .send({ title: 'Quiet event', category: 'Arts', date: '2099-01-10', startTime: '18:00', endTime: '19:00', placeKey: null, locationText: 'Somewhere', locationDetail: '', organizationId: null, isFree: true, priceDollars: null, priceNote: '', submit: false, description: '' });
    expect((res.body as OrganizerEventDTO).checkInEnabled).toBe(false);
    const withIt = await request(app)
      .post('/api/organizer/events')
      .set(auth('organizer'))
      .send({ title: 'Checked event', category: 'Arts', date: '2099-01-11', startTime: '18:00', endTime: '19:00', placeKey: null, locationText: 'Somewhere', locationDetail: '', organizationId: null, isFree: true, priceDollars: null, priceNote: '', submit: false, description: '', checkIn: true });
    expect((withIt.body as OrganizerEventDTO).checkInEnabled).toBe(true);
  });

  it('gives the organizer a code, and a QR link only while check-in is open', async () => {
    await settings({ enabled: false });
    expect(await status()).toMatchObject({ enabled: false, code: null, qrUrl: null });
    const on = (await settings({ enabled: true })).body as CheckInStatusDTO;
    expect(on.enabled).toBe(true);
    expect(on.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(on.open).toBe(false);
    expect(on.qrUrl).toBeNull();
    expect((await request(app).get(`/api/organizer/events/${eventId}/checkin`).set(auth('student'))).status).toBe(404);
  });

  it('never sends the QR secret to the website', async () => {
    const res = await request(app).get(`/api/events/${eventId}`);
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect((res.body as EventDetailDTO).checkIn.enabled).toBe(true);
  });
});

describe('The event page for its organizer', () => {
  it('marks the organizer (not admins or students) and does not count their views', async () => {
    const views = async () => (await Event.findById(eventId).lean())!.stats!.viewCount;
    const before = await views();
    const own = (await request(app).get(`/api/events/${eventId}`).set(auth('organizer'))).body as EventDetailDTO;
    expect(own.viewerIsOrganizer).toBe(true);
    expect(await views()).toBe(before);
    expect(((await request(app).get(`/api/events/${eventId}`).set(auth('admin'))).body as EventDetailDTO).viewerIsOrganizer).toBe(false);
    expect(((await request(app).get(`/api/events/${eventId}`)).body as EventDetailDTO).viewerIsOrganizer).toBe(false);
    expect(await views()).toBe(before + 2);
  });
});

describe('Checking in', () => {
  it('waits for the window, unless the organizer opens it early', async () => {
    const { code } = await status();
    const early = await checkIn({ code });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('checkin_not_open');
    const opened = (await settings({ openNow: true })).body as CheckInStatusDTO;
    expect(opened.open).toBe(true);
    expect(opened.qrUrl).toMatch(new RegExp(`/checkin/${eventId}\\?t=`));
  });

  it('rejects a wrong code and accepts the right one, without double counting', async () => {
    const wrong = await checkIn({ code: 'ZZZZZ' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details.code).toBeTruthy();
    const { code } = await status();
    const ok = await checkIn({ code: ` ${code!.toLowerCase()} ` });
    expect(ok.status).toBe(200);
    expect((ok.body as EventDetailDTO).viewer).toMatchObject({ going: true, checkedIn: true });
    await checkIn({ code });
    const s = await status();
    expect(s).toMatchObject({ checkedIn: 1, walkIns: 1 });
    const r = await Rsvp.findOne({ event: eventId, walkIn: true }).lean();
    expect(r!.checkedInAt).toBeInstanceOf(Date);
  });

  it('checks in with the QR token, and old tokens stop working', async () => {
    const { qrUrl } = await status();
    const token = new URL(qrUrl!).searchParams.get('t')!;
    const ok = await checkIn({ token }, 'admin');
    expect((ok.body as EventDetailDTO).viewer?.checkedIn).toBe(true);
    expect((await status()).checkedIn).toBe(2);

    const secret = (await Event.findById(eventId).select('+checkIn.secret').lean())!.checkIn!.secret!;
    const now = new Date();
    expect(validToken(eventId, secret, qrToken(eventId, secret, new Date(now.getTime() - 60_000)), now)).toBe(true);
    expect(validToken(eventId, secret, qrToken(eventId, secret, new Date(now.getTime() - 180_000)), now)).toBe(false);
    const stale = await checkIn({ token: qrToken(eventId, secret, new Date(now.getTime() - 180_000)) });
    expect(stale.body.error.code).toBe('bad_token');
  });

  it('refuses when the organizer turned check-in off, and a new code replaces the old one', async () => {
    const before = (await status()).code;
    const fresh = (await settings({ newCode: true })).body as CheckInStatusDTO;
    expect(fresh.code).not.toBe(before);
    expect((await checkIn({ code: before })).status).toBe(400);
    await settings({ enabled: false });
    expect((await checkIn({ code: fresh.code })).body.error.code).toBe('checkin_off');
    await settings({ enabled: true });
    expect((await status()).code).toBe(fresh.code);
  });

  it('counts the attendance in the planner and Insights only for events with check-in on', async () => {
    const insights = (await request(app).get(`/api/organizer/events/${eventId}/insights`).set(auth('organizer'))).body as InsightsDTO;
    expect(insights.event).toMatchObject({ checkInEnabled: true, stats: { checkedIn: 2 } });
    const pastIds = insights.past.map(p => p.id);
    const pastEvents = await Event.find({ _id: { $in: pastIds } }).lean();
    expect(pastEvents.every(e => e.checkIn?.enabled)).toBe(true);
  });
});
