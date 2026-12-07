import type { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttendeesDTO, EventDetailDTO, EventSummaryDTO, MeDTO, Page, PlaceDTO } from '@illi-knows/shared';
import { Event, Rsvp, User } from '../src/models/index.js';
import { seedDatabase, type SeedResult } from '../src/seed/seed.js';
import { auth, startDb, stopDb, testApp } from './setup.js';

let mem: MongoMemoryServer;
let seeded: SeedResult;
const app = testApp();

beforeAll(async () => {
  mem = await startDb();
  seeded = await seedDatabase({ fakeUsers: 60 });
});

afterAll(async () => {
  await stopDb(mem);
});

describe('seed', () => {
  it('builds a usable semester', async () => {
    expect(seeded.places).toBeGreaterThan(50);
    expect(seeded.reviewQueue).toBeGreaterThanOrEqual(6);
    expect(seeded.thisWeek).toBeGreaterThan(3);
    expect(seeded.rsvps).toBeGreaterThan(100);
  });

  it('keeps event totals in line with RSVPs', async () => {
    const e = await Event.findOne({ status: 'published', 'stats.goingCount': { $gt: 0 } }).lean();
    const going = await Rsvp.countDocuments({ event: e!._id, going: true });
    expect(e!.stats!.goingCount).toBe(going);
  });
});

describe('GET /api/health', () => {
  it('reports the database is up', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: 'up' });
  });
});

describe('Rate limits', () => {
  it('slows down a client that sends too many changes', async () => {
    const limited = testApp({ rateLimits: true });
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await request(limited).post('/api/nope').send({})).status;
    expect(last).toBe(429);
    const res = await request(limited).post('/api/nope').send({});
    expect(res.body.error.code).toBe('rate_limited');
    expect((await request(limited).get('/api/health')).status).toBe(200);
  });
});

describe('GET /api/events', () => {
  it('lists only upcoming published events, soonest first', async () => {
    const res = await request(app).get('/api/events?limit=100');
    expect(res.status).toBe(200);
    const items = (res.body as Page<EventSummaryDTO>).items;
    expect(items.length).toBeGreaterThan(5);
    const starts = items.map(e => Date.parse(e.startsAt));
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(items.every(e => Date.parse(e.endsAt) >= Date.now() - 60_000)).toBe(true);
    const ids = items.map(e => e.id);
    const statuses = await Event.find({ _id: { $in: ids } }).distinct('status');
    expect(statuses).toEqual(['published']);
  });

  it('limits to a date range and includes ended events only when asked', async () => {
    const from = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const upcoming = (await request(app).get(`/api/events?from=${from}&to=${to}&limit=100`)).body as Page<EventSummaryDTO>;
    expect(upcoming.items.every(e => Date.parse(e.endsAt) >= Date.now() - 60_000)).toBe(true);
    expect(upcoming.items.every(e => Date.parse(e.startsAt) < Date.parse(to))).toBe(true);
    const all = (await request(app).get(`/api/events?from=${from}&to=${to}&includePast=true&limit=100`)).body as Page<EventSummaryDTO>;
    expect(all.items.length).toBeGreaterThan(upcoming.items.length);
    expect(all.items.some(e => Date.parse(e.endsAt) < Date.now())).toBe(true);
    expect(all.items.every(e => Date.parse(e.startsAt) >= Date.parse(from))).toBe(true);
  });

  it('pages with a cursor without repeating events', async () => {
    const first = (await request(app).get('/api/events?limit=4')).body as Page<EventSummaryDTO>;
    expect(first.nextCursor).toBeTruthy();
    const second = (await request(app).get(`/api/events?limit=4&cursor=${first.nextCursor}`)).body as Page<EventSummaryDTO>;
    const overlap = second.items.filter(e => first.items.some(f => f.id === e.id));
    expect(overlap).toHaveLength(0);
    expect(Date.parse(second.items[0]!.startsAt)).toBeGreaterThanOrEqual(Date.parse(first.items.at(-1)!.startsAt));
  });

  it('filters by category, price, free food, source, place, and text', async () => {
    const social = (await request(app).get('/api/events?category=Social&limit=100')).body as Page<EventSummaryDTO>;
    expect(social.items.length).toBeGreaterThan(0);
    expect(social.items.every(e => e.category === 'Social')).toBe(true);

    const food = (await request(app).get('/api/events?freeFood=true&limit=100')).body as Page<EventSummaryDTO>;
    expect(food.items.length).toBeGreaterThan(0);
    expect(food.items.every(e => e.freeFood)).toBe(true);
    expect(new Set(food.items.map(e => e.category)).size).toBeGreaterThan(1);

    const free = (await request(app).get('/api/events?free=true&limit=100')).body as Page<EventSummaryDTO>;
    expect(free.items.every(e => e.price.isFree)).toBe(true);

    const ig = (await request(app).get('/api/events?source=instagram&limit=100')).body as Page<EventSummaryDTO>;
    expect(ig.items.every(e => e.source.kind === 'instagram')).toBe(true);

    const quad = (await request(app).get('/api/events?place=main-quad&limit=100')).body as Page<EventSummaryDTO>;
    expect(quad.items.length).toBeGreaterThan(0);
    expect(quad.items.every(e => e.place?.key === 'main-quad')).toBe(true);

    const nowhere = (await request(app).get('/api/events?place=moon')).body as Page<EventSummaryDTO>;
    expect(nowhere.items).toEqual([]);

    const search = (await request(app).get('/api/events?q=pancake')).body as Page<EventSummaryDTO>;
    expect(search.items.some(e => e.title.includes('pancake'))).toBe(true);
  });

  it('finds events from the start of a word, in any case', async () => {
    const partial = (await request(app).get('/api/events?q=PANC&limit=100')).body as Page<EventSummaryDTO>;
    expect(partial.items.some(e => e.title.includes('pancake'))).toBe(true);

    // The middle of a word doesn't count as a match.
    const middle = (await request(app).get('/api/events?q=ancake&limit=100')).body as Page<EventSummaryDTO>;
    expect(middle.items.some(e => e.title.includes('pancake'))).toBe(false);

    // Regex characters are searched as plain text instead of breaking the query.
    const symbols = await request(app).get('/api/events?q=(pan');
    expect(symbols.status).toBe(200);
    expect(symbols.body.items).toEqual([]);
  });

  it('tells cards which events have a banner, without sending the image', async () => {
    const page = (await request(app).get('/api/events?limit=5')).body as Page<EventSummaryDTO>;
    const id = page.items[0]!.id;
    await Event.updateOne({ _id: id }, { $set: { banner: { version: 'v-test', mediaType: 'image/webp', data: Buffer.from('img') } } });
    const after = (await request(app).get('/api/events?limit=5')).body as Page<EventSummaryDTO>;
    const card = after.items.find(e => e.id === id)!;
    expect(card.bannerVersion).toBe('v-test');
    expect(JSON.stringify(card)).not.toContain('data');
    expect(after.items.filter(e => e.id !== id).every(e => e.bannerVersion === undefined)).toBe(true);
    await Event.updateOne({ _id: id }, { $unset: { banner: 1 } });
  });

  it('rejects bad filters with a 400', async () => {
    const old = await request(app).get('/api/events?category=Food');
    expect(old.status).toBe(400);
    const res = await request(app).get('/api/events?category=Gaming');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
  });

  it("includes the viewer's own RSVP when signed in", async () => {
    const list = (await request(app).get('/api/events?limit=1')).body as Page<EventSummaryDTO>;
    const target = list.items[0]!;
    await request(app).get('/api/me').set(auth('student'));
    const me = await User.findOne({ email: 'pat.lee@illinois.edu' });
    await Rsvp.create({ user: me!._id, event: target.id, anonymous: true });
    const signedIn = (await request(app).get('/api/events?limit=1').set(auth('student'))).body as Page<EventSummaryDTO>;
    expect(signedIn.items[0]!.viewer).toMatchObject({ going: true, anonymous: true });
    expect(list.items[0]!.viewer).toBeNull();
  });
});

describe('GET /api/events/:id', () => {
  it('returns a published event and counts the view', async () => {
    const e = await Event.findOne({ status: 'published' }).lean();
    const before = e!.stats!.viewCount;
    const res = await request(app).get(`/api/events/${e!._id}`);
    expect(res.status).toBe(200);
    expect((res.body as EventDetailDTO).title).toBe(e!.title);
    const after = await Event.findById(e!._id).lean();
    expect(after!.stats!.viewCount).toBe(before + 1);
  });

  it('hides events in review from guests but shows them to admins', async () => {
    const e = await Event.findOne({ status: 'in_review' }).lean();
    expect((await request(app).get(`/api/events/${e!._id}`)).status).toBe(404);
    await request(app).get('/api/me').set(auth('admin'));
    await User.updateOne({ email: 'sam.admin@illinois.edu' }, { $addToSet: { roles: 'admin' } });
    expect((await request(app).get(`/api/events/${e!._id}`).set(auth('admin'))).status).toBe(200);
  });

  it('returns 400 for a malformed id and 404 for an unknown one', async () => {
    expect((await request(app).get('/api/events/not-an-id')).status).toBe(400);
    expect((await request(app).get('/api/events/0123456789abcdef01234567')).status).toBe(404);
  });
});

describe('GET /api/events/:id/attendees', () => {
  it('never lists anonymous RSVPs', async () => {
    const anon = await Rsvp.findOne({ anonymous: true, going: true }).lean();
    const res = await request(app).get(`/api/events/${anon!.event}/attendees?limit=50`);
    expect(res.status).toBe(200);
    const body = res.body as AttendeesDTO;
    const hidden = await Rsvp.find({ event: anon!.event, anonymous: true }).distinct('user');
    expect(body.shown.some(a => hidden.some(h => String(h) === a.id))).toBe(false);
    const event = await Event.findById(anon!.event).lean();
    expect(body.total).toBe(event!.stats!.goingCount);
  });
});

describe('GET /api/places', () => {
  it('lists every map place', async () => {
    const res = await request(app).get('/api/places');
    expect(res.status).toBe(200);
    const places = res.body as PlaceDTO[];
    const union = places.find(p => p.key === 'illini-union');
    expect(union).toBeDefined();
    expect(union!.center[0]).toBeCloseTo(-88.227, 2);
    expect(union!.center[1]).toBeCloseTo(40.109, 2);
    expect(union!.outline!.length).toBeGreaterThan(3);
  });
});

describe('/api/me', () => {
  it('requires sign-in', async () => {
    const res = await request(app).get('/api/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('auth_required');
  });

  it('creates the account on first sign-in and reuses it after', async () => {
    const first = (await request(app).get('/api/me').set(auth('student'))).body as MeDTO;
    const second = (await request(app).get('/api/me').set(auth('student'))).body as MeDTO;
    expect(first.email).toBe('pat.lee@illinois.edu');
    expect(first.roles).toEqual(['student']);
    expect(second.id).toBe(first.id);
  });

  it('links a pre-made account by email', async () => {
    await User.deleteOne({ email: 'pat.lee@illinois.edu' });
    const premade = await User.create({ name: 'Pat Lee', email: 'pat.lee@illinois.edu', roles: ['student', 'organizer'] });
    const me = (await request(app).get('/api/me').set(auth('student'))).body as MeDTO;
    expect(me.id).toBe(String(premade._id));
    expect(me.roles).toContain('organizer');
  });

  it('rejects emails outside illinois.edu, unverified emails, and bad tokens', async () => {
    const outsider = await request(app).get('/api/me').set(auth('outsider'));
    expect(outsider.status).toBe(403);
    expect(outsider.body.error.code).toBe('email_domain');
    const unverified = await request(app).get('/api/me').set(auth('unverified'));
    expect(unverified.body.error.code).toBe('email_unverified');
    const bad = await request(app).get('/api/me').set({ Authorization: 'Bearer nope' });
    expect(bad.status).toBe(401);
  });

  it('lets pre-made grader logins in, and no other grader-domain account', async () => {
    const stranger = await request(app).get('/api/me').set(auth('unknownGrader'));
    expect(stranger.status).toBe(403);
    expect(stranger.body.error.code).toBe('email_domain');
    await User.create({ name: 'TA Admin', email: 'ta.admin@illi-knows.test', roles: ['student', 'organizer', 'admin'] });
    const me = await request(app).get('/api/me').set(auth('grader'));
    expect(me.status).toBe(200);
    expect((me.body as MeDTO).roles).toEqual(['student', 'organizer', 'admin']);
  });

  it('updates preferences and rejects unknown values', async () => {
    const ok = await request(app).patch('/api/me/preferences').set(auth('student')).send({ defaultReminder: '1d', rsvpAnonymously: true });
    expect(ok.status).toBe(200);
    expect((ok.body as MeDTO).preferences).toMatchObject({ defaultReminder: '1d', rsvpAnonymously: true });
    const bad = await request(app).patch('/api/me/preferences').set(auth('student')).send({ defaultReminder: '2h' });
    expect(bad.status).toBe(400);
  });
});
