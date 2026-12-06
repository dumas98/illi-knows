import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import {
  FEED_KINDS,
  HOLD_FLAGS,
  REVIEW_ACTIONS,
  REVIEW_CHECKS,
  type ReviewCheck,
  type ApproveAllResultDTO,
  type FeedQueueDTO,
  REVIEW_TABS,
  type FeedKind,
  type FlagCode,
  type SourceKind,
  type ReviewDecision,
  type ReviewItemDTO,
  type ReviewQueueDTO,
  type ReviewTab,
  type SourceSummaryDTO
} from '@illi-knows/shared';
import { currentUser, requireRole } from '../auth/middleware.js';
import { HttpError, notFound, unauthorized } from '../lib/errors.js';
import { toOrganizerEvent, type LeanOrganizerEvent } from '../lib/organizerEvent.js';
import { objectId, parse } from '../lib/validate.js';
import { Event, Source, type UserDoc } from '../models/index.js';
import { eventWithImages, makeBanner, makeThumbnail, prepareDescriptionImages, readEventUpload } from '../services/bannerImage.js';
import { findDuplicate } from '../services/duplicates.js';
import { TipBody, toFields } from '../services/eventInput.js';

const DAY = 86_400_000;
/** "Approved" shows what was approved in the last two weeks. */
const APPROVED_WINDOW_MS = 14 * DAY;

interface Named {
  _id: Types.ObjectId;
  name?: string;
  title?: string;
}

interface LeanReviewEvent extends Omit<LeanOrganizerEvent, 'review' | 'createdBy' | 'source'> {
  createdBy?: Named | null;
  source?: { kind?: string | null; handle?: string | null; url?: string | null; feed?: Named | null } | null;
  review?: {
    note?: string | null;
    flags?: { code: string; message?: string | null; relatedEvent?: Named | null }[] | null;
    history?: { decision: string; at?: Date | null; by?: Named | null; note?: string | null }[] | null;
  } | null;
}

function fromLabel(e: LeanReviewEvent): string {
  const kind = (e.source?.kind ?? 'organizer') as SourceKind;
  if (kind === 'organizer') {
    const who = e.createdBy?.name;
    return who ? (e.host.organization ? `Submitted by ${who}, ${e.host.name}` : `Submitted by ${who}`) : `Submitted by ${e.host.name}`;
  }
  if (kind === 'instagram') return `Instagram, ${e.source?.handle ?? e.host.name}`;
  if (kind === 'event_board') return `Event board, ${e.source?.feed?.name ?? e.host.name}`;
  return e.createdBy?.name ? `Word of mouth, entered by ${e.createdBy.name}` : 'Word of mouth';
}

export function toReviewItem(e: LeanReviewEvent, now = new Date()): ReviewItemDTO {
  const last = e.review?.history?.at(-1);
  return {
    ...toOrganizerEvent(
      { ...e, createdBy: e.createdBy?._id ?? null, source: e.source ? { kind: e.source.kind, handle: e.source.handle, url: e.source.url } : null, review: e.review } as LeanOrganizerEvent,
      now
    ),
    reviewNote: e.review?.note ?? null,
    from: fromLabel(e),
    flags: (e.review?.flags ?? []).map(f => ({
      code: f.code as FlagCode,
      message: f.message ?? '',
      relatedEvent: f.relatedEvent ? { id: String(f.relatedEvent._id), title: f.relatedEvent.title ?? '' } : null
    })),
    lastDecision: last
      ? { decision: last.decision as ReviewDecision, at: (last.at ?? now).toISOString(), by: last.by?.name ?? null, note: last.note ?? null }
      : null
  };
}

function tabFilter(tab: ReviewTab, now: Date): Record<string, unknown> {
  switch (tab) {
    case 'pending':
      return { status: 'in_review' };
    case 'approved':
      return { status: 'published', 'review.history': { $elemMatch: { decision: 'approved', at: { $gte: new Date(now.getTime() - APPROVED_WINDOW_MS) } } } };
    default:
      return { status: tab };
  }
}

async function loadItem(id: Types.ObjectId): Promise<LeanReviewEvent> {
  const e = await Event.findById(id)
    .populate('location.place', 'key name')
    .populate('createdBy', 'name')
    .populate('source.feed', 'name')
    .populate('review.flags.relatedEvent', 'title')
    .populate('review.history.by', 'name')
    .lean<LeanReviewEvent>();
  if (!e) throw notFound('Event not found.');
  return e;
}

const QueueQuery = z.object({ tab: z.enum(REVIEW_TABS).default('pending'), check: z.enum(REVIEW_CHECKS).default('all') });

/** Narrows a tab to listings with one kind of flag, or none at all. */
function checkFilter(check: ReviewCheck): Record<string, unknown> {
  if (check === 'all') return {};
  if (check === 'clean') return { 'review.flags.0': { $exists: false } };
  return { 'review.flags.code': check };
}
const ReopenBody = z.object({ ids: z.array(objectId).min(1).max(1000) }).strict();

/** Pending listings from one feed that "Approve all" may publish: nothing a person must check, and not over yet. */
function readyFilter(feed: Types.ObjectId, now: Date): Record<string, unknown> {
  return { status: 'in_review', 'source.feed': feed, endsAt: { $gte: now }, 'review.flags.code': { $nin: HOLD_FLAGS } };
}
const DecisionBody = z
  .object({
    action: z.enum(REVIEW_ACTIONS),
    note: z.string().trim().max(1000, 'Keep the note under 1,000 characters.').optional()
  })
  .strict();

function admin(res: Parameters<typeof currentUser>[0]): UserDoc {
  const user = currentUser(res);
  if (!user) throw unauthorized();
  return user;
}

export function reviewRouter(): Router {
  const router = Router();
  router.use(requireRole('admin'));

  router.get('/queue', async (req, res) => {
    const { tab, check } = parse(QueueQuery, req.query);
    const now = new Date();
    const [docs, checkCounts, ...counts] = await Promise.all([
      Event.find({ ...tabFilter(tab, now), ...checkFilter(check) })
        .sort(tab === 'pending' ? { startsAt: 1 } : { updatedAt: -1 })
        .limit(200)
        .populate('location.place', 'key name')
        .populate('createdBy', 'name')
        .populate('source.feed', 'name')
        .populate('review.flags.relatedEvent', 'title')
        .populate('review.history.by', 'name')
        .lean<LeanReviewEvent[]>(),
      Promise.all(REVIEW_CHECKS.map(c => Event.countDocuments({ ...tabFilter(tab, now), ...checkFilter(c) }))),
      ...REVIEW_TABS.map(t => Event.countDocuments(tabFilter(t, now)))
    ]);
    const body: ReviewQueueDTO = {
      tab,
      check,
      items: docs.map(e => toReviewItem(e, now)),
      counts: Object.fromEntries(REVIEW_TABS.map((t, i) => [t, counts[i] ?? 0])) as Record<ReviewTab, number>,
      checkCounts: Object.fromEntries(REVIEW_CHECKS.map((c, i) => [c, checkCounts[i] ?? 0])) as Record<ReviewCheck, number>
    };
    res.json(body);
  });

  router.post('/events/:id/decision', async (req, res) => {
    const user = admin(res);
    const id = parse(objectId, req.params.id);
    const { action, note } = parse(DecisionBody, req.body);
    const e = await Event.findById(id).select('status publishedAt').lean();
    if (!e) throw notFound('Event not found.');
    const now = new Date();

    const allowed: Record<typeof action, string[]> = {
      approve: ['in_review'],
      request_changes: ['in_review'],
      reject: ['in_review'],
      reopen: ['published', 'changes_requested', 'rejected']
    };
    if (!allowed[action].includes(e.status)) {
      throw new HttpError(409, 'wrong_status', action === 'reopen' ? 'This listing is already pending.' : 'Only pending listings can be decided. Move it back to pending first.');
    }
    if (action === 'request_changes' && !note) {
      throw new HttpError(400, 'invalid_request', 'Tell the organizer what to change.', { note: ['Tell the organizer what to change.'] });
    }

    const entry = {
      approve: { decision: 'approved', status: 'published' },
      request_changes: { decision: 'changes_requested', status: 'changes_requested' },
      reject: { decision: 'rejected', status: 'rejected' },
      reopen: { decision: 'submitted', status: 'in_review' }
    }[action];
    const set: Record<string, unknown> = { status: entry.status };
    if (action === 'approve' && !e.publishedAt) set.publishedAt = now;
    if (action === 'request_changes' || action === 'reject') set['review.note'] = note ?? '';
    await Event.updateOne(
      { _id: id },
      {
        $set: set,
        ...(action === 'approve' || action === 'reopen' ? { $unset: { 'review.note': 1 } } : {}),
        $push: { 'review.history': { decision: entry.decision, by: user._id, note: action === 'reopen' ? 'Moved back to pending' : note, at: now } }
      }
    );
    res.json(toReviewItem(await loadItem(id)));
  });

  router.get('/sources', async (_req, res) => {
    const [sources, pending] = await Promise.all([
      Source.find({ active: true }).lean(),
      Event.aggregate<{ _id: string; n: number }>([{ $match: { status: 'in_review' } }, { $group: { _id: '$source.kind', n: { $sum: 1 } } }])
    ]);
    const waiting = new Map(pending.map(p => [p._id, p.n]));
    const body: SourceSummaryDTO[] = FEED_KINDS.map((kind: FeedKind) => {
      const list = sources.filter(s => s.kind === kind);
      const runs = list.map(s => s.lastRun?.at).filter((d): d is Date => !!d);
      const automatic = list.filter(s => s.mode === 'automatic');
      return {
        kind,
        label: { event_board: 'Event boards', instagram: 'Instagram accounts', word_of_mouth: 'Word of mouth' }[kind],
        mode: automatic.length ? 'automatic' : 'manual',
        sources: list.length,
        syncEveryMinutes: automatic.length ? Math.min(...automatic.map(s => s.syncEveryMinutes ?? 30)) : null,
        lastRunAt: runs.length ? new Date(Math.max(...runs.map(d => d.getTime()))).toISOString() : null,
        newListings: list.reduce((n, s) => n + (s.lastRun?.newListings ?? 0), 0),
        pending: waiting.get(kind) ?? 0,
        error: list.find(s => s.lastRun?.error)?.lastRun?.error ?? null
      };
    });
    res.json(body);
  });

  /** Each feed with listings waiting, and how many "Approve all" would publish. */
  router.get('/feeds', async (_req, res) => {
    const now = new Date();
    const rows = await Event.aggregate<{ _id: Types.ObjectId; pending: number; ready: number }>([
      { $match: { status: 'in_review', 'source.feed': { $exists: true } } },
      {
        $group: {
          _id: '$source.feed',
          pending: { $sum: 1 },
          ready: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$endsAt', now] }, { $eq: [{ $size: { $setIntersection: [{ $ifNull: ['$review.flags.code', []] }, HOLD_FLAGS] } }, 0] }] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);
    const feeds = await Source.find({ _id: { $in: rows.map(r => r._id) } }).select('name kind').lean();
    const byId = new Map(feeds.map(f => [String(f._id), f]));
    const body: FeedQueueDTO[] = rows
      .filter(r => byId.has(String(r._id)))
      .map(r => {
        const f = byId.get(String(r._id))!;
        return { id: String(r._id), name: f.name, kind: f.kind as FeedKind, pending: r.pending, ready: r.ready, held: r.pending - r.ready };
      })
      .sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
    res.json(body);
  });

  /** Publishes every pending listing from one feed that has nothing a person must check. */
  router.post('/feeds/:id/approve-all', async (req, res) => {
    const user = admin(res);
    const feed = parse(objectId, req.params.id);
    const source = await Source.findById(feed).select('name').lean();
    if (!source) throw notFound('Source not found.');
    const now = new Date();
    const ids = (await Event.find(readyFilter(feed, now)).select('_id').lean()).map(e => e._id);
    if (ids.length) {
      await Event.updateMany(
        { _id: { $in: ids }, status: 'in_review' },
        {
          $set: { status: 'published' },
          $unset: { 'review.note': 1 },
          $push: { 'review.history': { decision: 'approved', by: user._id, note: `Approved with all from ${source.name}`, at: now } }
        }
      );
      await Event.updateMany({ _id: { $in: ids }, publishedAt: null }, { $set: { publishedAt: now } });
    }
    const held = await Event.countDocuments({ status: 'in_review', 'source.feed': feed });
    const body: ApproveAllResultDTO = { approved: ids.length, held, ids: ids.map(String) };
    res.json(body);
  });

  /** Undo for a batch: moves the given listings back to pending, if they're still published. */
  router.post('/reopen', async (req, res) => {
    const user = admin(res);
    const { ids } = parse(ReopenBody, req.body);
    const result = await Event.updateMany(
      { _id: { $in: ids }, status: 'published' },
      { $set: { status: 'in_review' }, $push: { 'review.history': { decision: 'submitted', by: user._id, note: 'Moved back to pending', at: new Date() } } }
    );
    res.json({ reopened: result.modifiedCount });
  });

  /** A word-of-mouth tip typed in by an admin. It joins the queue like any other listing. */
  router.post('/tips', readEventUpload, async (req, res) => {
    const user = admin(res);
    const { fields: input, image, thumbnail: thumbnailFile, descriptionFiles } = await eventWithImages(req);
    const body = parse(TipBody, input);
    const now = new Date();
    const { flags, ...fields } = await toFields(user, { ...body, submit: true }, now, { hostName: body.hostName });
    const duplicate = await findDuplicate({ title: fields.title, startsAt: fields.startsAt, place: fields.location.place });
    const allFlags = [
      ...flags,
      ...(duplicate ? [{ code: 'possible_duplicate' as const, message: `Possible duplicate of ${duplicate.title}`, relatedEvent: duplicate.id }] : [])
    ];
    const banner = image ? await makeBanner(Buffer.from(await image.arrayBuffer())) : undefined;
    const thumbnail = thumbnailFile ? await makeThumbnail(thumbnailFile) : undefined;
    const descriptionImages = await prepareDescriptionImages(fields.descriptionHtml, descriptionFiles);
    const feed = await Source.findOneAndUpdate(
      { kind: 'word_of_mouth', name: 'Flyers and tips' },
      { $set: { mode: 'manual', active: true, lastRun: { at: now, newListings: 1 } } },
      { upsert: true, returnDocument: 'after' }
    );
    const created = await Event.create({
      ...fields,
      descriptionImages,
      ...(banner ? { banner } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      createdBy: user._id,
      source: { kind: 'word_of_mouth', feed: feed._id },
      status: 'in_review',
      review: { flags: allFlags, history: [{ decision: 'submitted', by: user._id, at: now }] }
    });
    res.status(201).json(toReviewItem(await loadItem(created._id)));
  });

  return router;
}
