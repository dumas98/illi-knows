import { Router, type RequestHandler } from 'express';
import type { Types } from 'mongoose';
import { CHECKIN_QR_SECONDS, FOUND_VIA, FOUND_VIA_LABELS, type CheckInStatusDTO, type EventStatus, type FoundVia, type InsightsDTO } from '@illi-knows/shared';
import { z } from 'zod';
import { currentUser, requireUser } from '../auth/middleware.js';
import { HttpError, notFound, unauthorized } from '../lib/errors.js';
import { toOrganizerEvent, type LeanOrganizerEvent } from '../lib/organizerEvent.js';
import { objectId, parse } from '../lib/validate.js';
import { Event, Organization, Rsvp, User, type UserDoc } from '../models/index.js';
import { eventWithImages, makeBanner, makeThumbnail, prepareDescriptionImages, readBanner, readEventUpload } from '../services/bannerImage.js';
import { checkInKeys, checkInWindow, qrToken } from '../services/checkin.js';
import { EventBody, rescheduleReminders, toFields } from '../services/eventInput.js';

const DAY = 86_400_000;
const UpdateEventBody = EventBody.extend({ removeBanner: z.boolean().optional(), removeThumbnail: z.boolean().optional() });

const CheckInSettings = z
  .object({
    enabled: z.boolean().optional(),
    /** Open check-in now instead of 30 minutes before the start. */
    openNow: z.literal(true).optional(),
    /** Replace the code and QR secret, e.g. after the code was shared. */
    newCode: z.literal(true).optional()
  })
  .strict();

/** Turning check-in on makes a code and QR secret the first time; turning it off keeps them. */
async function setCheckIn(id: Types.ObjectId, enabled: boolean): Promise<void> {
  if (!enabled) {
    await Event.updateOne({ _id: id }, { $set: { 'checkIn.enabled': false } });
    return;
  }
  const e = await Event.findById(id).select('checkIn.code').lean();
  await Event.updateOne({ _id: id }, { $set: { 'checkIn.enabled': true, ...(e?.checkIn?.code ? {} : checkInKeys()) } });
}

function me(res: Parameters<typeof currentUser>[0]): UserDoc {
  const user = currentUser(res);
  if (!user) throw unauthorized();
  return user;
}

async function scopeFor(user: UserDoc): Promise<Record<string, unknown>> {
  const orgIds = await Organization.find({ 'members.user': user._id }).distinct('_id');
  return { $or: [{ createdBy: user._id }, { 'host.organization': { $in: orgIds } }] };
}

async function loadManaged(user: UserDoc, id: Types.ObjectId): Promise<LeanOrganizerEvent> {
  const e = await Event.findOne({ _id: id, ...(await scopeFor(user)) })
    .populate('location.place', 'key name')
    .lean<LeanOrganizerEvent>();
  if (!e) throw notFound('Event not found.');
  return e;
}

function requireEditable(event: LeanOrganizerEvent, now: Date) {
  if (event.endsAt < now) throw new HttpError(409, 'event_ended', "This event has ended, so it can't be edited.");
  if (event.status === 'rejected' || event.status === 'cancelled') {
    throw new HttpError(409, 'not_editable', `This event was ${event.status}, so it can't be edited.`);
  }
}

export function organizerRouter({ webUrl }: { webUrl: string }): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/events', async (_req, res) => {
    const user = me(res);
    const docs = await Event.find(await scopeFor(user))
      .sort({ startsAt: -1 })
      .limit(300)
      .populate('location.place', 'key name')
      .lean<LeanOrganizerEvent[]>();
    const now = new Date();
    res.json(docs.map(e => toOrganizerEvent(e, now)));
  });

  router.get('/events/:id', async (req, res) => {
    res.json(toOrganizerEvent(await loadManaged(me(res), parse(objectId, req.params.id))));
  });

  router.post('/events', readEventUpload, async (req, res) => {
    const user = me(res);
    const { fields: input, image, thumbnail: thumbnailFile, descriptionFiles } = await eventWithImages(req);
    const body = parse(EventBody, input);
    const now = new Date();
    const { flags, ...fields } = await toFields(user, body, now);
    const status: EventStatus = body.submit ? 'in_review' : 'draft';
    const banner = image ? await makeBanner(Buffer.from(await image.arrayBuffer())) : undefined;
    const thumbnail = thumbnailFile ? await makeThumbnail(thumbnailFile) : undefined;
    const descriptionImages = await prepareDescriptionImages(fields.descriptionHtml, descriptionFiles);
    const created = await Event.create({
      ...fields,
      descriptionImages,
      ...(banner ? { banner } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      createdBy: user._id,
      source: { kind: 'organizer' },
      status,
      review: { flags, history: body.submit ? [{ decision: 'submitted', by: user._id, at: now }] : [] }
    });
    if (body.checkIn) await setCheckIn(created._id, true);
    if (!user.roles.includes('organizer')) await User.updateOne({ _id: user._id }, { $addToSet: { roles: 'organizer' } });
    res.status(201).json(toOrganizerEvent(await loadManaged(user, created._id)));
  });

  router.put('/events/:id', readEventUpload, async (req, res) => {
    const user = me(res);
    const id = parse(objectId, req.params.id);
    const existing = await loadManaged(user, id);
    const now = new Date();
    requireEditable(existing, now);
    const { fields: input, image, thumbnail: thumbnailFile, descriptionFiles } = await eventWithImages(req);
    const { removeBanner, removeThumbnail, ...body } = parse(UpdateEventBody, input);
    if (removeBanner && image) {
      throw new HttpError(400, 'invalid_banner', 'Choose whether to remove or replace the banner.');
    }
    if (removeThumbnail && thumbnailFile) {
      const message = 'Choose whether to remove or replace the thumbnail.';
      throw new HttpError(400, 'invalid_thumbnail', message, { thumbnail: [message] });
    }
    // Live or waiting events always go back to review; drafts and returned events can stay as they are.
    const submit = body.submit || existing.status === 'published' || existing.status === 'in_review';
    const { flags, ...fields } = await toFields(user, { ...body, submit }, now);
    const status: EventStatus = submit ? 'in_review' : (existing.status as EventStatus);
    const banner = image ? await makeBanner(Buffer.from(await image.arrayBuffer())) : undefined;
    const thumbnail = thumbnailFile ? await makeThumbnail(thumbnailFile) : undefined;
    const descriptionImages = await prepareDescriptionImages(fields.descriptionHtml, descriptionFiles, id);
    const update: Record<string, unknown> = {
      // Hosting as yourself makes you the owner, so you keep access once the organization is removed.
      $set: { ...fields, descriptionImages, ...(banner ? { banner } : {}), ...(thumbnail ? { thumbnail } : {}), status, 'review.flags': flags, ...(fields.host.organization ? {} : { createdBy: user._id }) },
      ...((removeBanner || removeThumbnail) ? { $unset: { ...(removeBanner ? { banner: 1 } : {}), ...(removeThumbnail ? { thumbnail: 1 } : {}) } } : {}),
      ...(submit ? { $push: { 'review.history': { decision: 'submitted', by: user._id, at: now } } } : {})
    };
    const changingBanner = !!banner || !!removeBanner;
    const changingThumbnail = !!thumbnail || !!removeThumbnail;
    const changingImages = changingBanner || changingThumbnail || descriptionFiles.size > 0;
    const filter = changingImages
      ? {
        _id: id,
        status: existing.status as EventStatus,
        endsAt: { $gte: new Date() },
        ...(changingBanner ? { 'banner.version': existing.banner?.version ?? null } : {}),
        ...(changingThumbnail ? { 'thumbnail.version': existing.thumbnail?.version ?? null } : {}),
        ...(await scopeFor(user))
      }
      : { _id: id };
    const result = await Event.updateOne(filter, update, { runValidators: true });
    if (changingImages && !result.matchedCount) {
      throw new HttpError(409, 'event_changed', 'This event changed while saving. Reload and try again.');
    }
    if (body.checkIn !== undefined && body.checkIn !== !!existing.checkIn?.enabled) await setCheckIn(id, body.checkIn);
    if (fields.startsAt.getTime() !== existing.startsAt.getTime()) await rescheduleReminders(id, fields.startsAt);
    res.json(toOrganizerEvent(await loadManaged(user, id)));
  });

  const saveBanner: RequestHandler = async (req, res) => {
    const user = me(res);
    const id = parse(objectId, req.params.id);
    const existing = await loadManaged(user, id);
    requireEditable(existing, new Date());
    const remove = req.method === 'DELETE';
    if (remove && !existing.banner?.version) return void res.json(toOrganizerEvent(existing));

    const banner = remove ? null : await makeBanner(req.body);
    const now = new Date();
    requireEditable(existing, now);
    const published = existing.status === 'published';
    const update: Record<string, unknown> = {
      $set: { ...(banner ? { banner } : {}), ...(published ? { status: 'in_review' } : {}) },
      ...(!banner ? { $unset: { banner: 1 } } : {}),
      ...(published ? { $push: { 'review.history': { decision: 'submitted', by: user._id, at: now } } } : {})
    };
    const saved = await Event.findOneAndUpdate(
      { _id: id, status: existing.status as EventStatus, endsAt: { $gte: now }, ...(await scopeFor(user)) },
      update,
      { returnDocument: 'after', runValidators: true }
    ).populate('location.place', 'key name').lean<LeanOrganizerEvent>();
    if (!saved) throw new HttpError(409, 'event_changed', 'This event changed while saving the banner. Reload and try again.');
    res.json(toOrganizerEvent(saved));
  };

  router.put('/events/:id/banner', readBanner, saveBanner);
  router.delete('/events/:id/banner', saveBanner);

  router.delete('/events/:id', async (req, res) => {
    const user = me(res);
    const id = parse(objectId, req.params.id);
    await loadManaged(user, id);
    await Rsvp.deleteMany({ event: id });
    await Event.deleteOne({ _id: id });
    res.status(204).end();
  });

  const checkInStatus = async (user: UserDoc, id: Types.ObjectId): Promise<CheckInStatusDTO> => {
    await loadManaged(user, id);
    const e = await Event.findById(id).select('+checkIn.secret title status startsAt endsAt checkIn.enabled checkIn.code checkIn.openedAt').lean();
    if (!e) throw notFound('Event not found.');
    const now = new Date();
    const { opensAt, closesAt } = checkInWindow(e);
    const [checkedIn, walkIns, going] = await Promise.all([
      Rsvp.countDocuments({ event: id, checkedInAt: { $exists: true } }),
      Rsvp.countDocuments({ event: id, walkIn: true, checkedInAt: { $exists: true } }),
      Rsvp.countDocuments({ event: id, going: true })
    ]);
    const enabled = !!e.checkIn?.enabled && !!e.checkIn.secret;
    const open = enabled && e.status === 'published' && now >= opensAt && now <= closesAt;
    return {
      eventId: String(id),
      title: e.title,
      enabled,
      published: e.status === 'published',
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
      open,
      code: enabled ? (e.checkIn?.code ?? null) : null,
      qrUrl: open ? `${webUrl.replace(/\/$/, '')}/checkin/${String(id)}?t=${qrToken(String(id), e.checkIn!.secret!, now)}` : null,
      refreshInSeconds: Math.min(15, CHECKIN_QR_SECONDS),
      checkedIn,
      walkIns,
      going
    };
  };

  router.get('/events/:id/checkin', async (req, res) => {
    res.json(await checkInStatus(me(res), parse(objectId, req.params.id)));
  });

  router.put('/events/:id/checkin', async (req, res) => {
    const user = me(res);
    const id = parse(objectId, req.params.id);
    const e = await loadManaged(user, id);
    if (e.endsAt < new Date()) throw new HttpError(409, 'event_ended', 'This event has ended.');
    const body = parse(CheckInSettings, req.body);
    if (body.enabled !== undefined) await setCheckIn(id, body.enabled);
    if (body.openNow) await Event.updateOne({ _id: id }, { $set: { 'checkIn.openedAt': new Date() } });
    if (body.newCode) await Event.updateOne({ _id: id }, { $set: checkInKeys() });
    res.json(await checkInStatus(user, id));
  });

  router.get('/events/:id/insights', async (req, res) => {
    const user = me(res);
    const id = parse(objectId, req.params.id);
    const e = await loadManaged(user, id);
    const rsvps = await Rsvp.find({ event: id, going: true }).select('createdAt foundVia').lean<{ createdAt: Date; foundVia?: FoundVia | null }[]>();

    const byDay = new Array<number>(14).fill(0);
    let earlier = 0;
    for (const r of rsvps) {
      const daysBefore = Math.max(0, Math.floor((e.startsAt.getTime() - r.createdAt.getTime()) / DAY));
      if (daysBefore < 14) byDay[daysBefore]! += 1;
      else earlier += 1;
    }
    const via = new Map<FoundVia, number>();
    for (const r of rsvps) via.set(r.foundVia ?? 'other', (via.get(r.foundVia ?? 'other') ?? 0) + 1);

    // Only events that used check-in have attendance to compare.
    const past = await Event.find({ ...(await scopeFor(user)), status: 'published', 'checkIn.enabled': true, endsAt: { $lt: new Date() } })
      .sort({ startsAt: -1 })
      .limit(8)
      .select('title startsAt stats')
      .lean<LeanOrganizerEvent[]>();

    const body: InsightsDTO = {
      event: toOrganizerEvent(e),
      rsvpsByDay: byDay.map((count, daysBefore) => ({ daysBefore, count })).reverse(),
      earlier,
      foundVia: FOUND_VIA.map(v => ({ label: FOUND_VIA_LABELS[v], value: via.get(v) ?? 0 }))
        .filter(d => d.value > 0)
        .sort((a, b) => b.value - a.value),
      past: past.reverse().map(p => ({
        id: String(p._id),
        title: p.title,
        startsAt: p.startsAt.toISOString(),
        going: p.stats?.goingCount ?? 0,
        checkedIn: p.stats?.checkInCount ?? 0
      }))
    };
    res.json(body);
  });

  return router;
}
