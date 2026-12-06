import type { Types } from 'mongoose';
import type {
  Category,
  EventDetailDTO,
  EventLocationType,
  EventStatus,
  EventSummaryDTO,
  PlaceDTO,
  PlaceKind,
  PlaceRefDTO,
  Reminder,
  SourceKind,
  ViewerRsvpDTO
} from '@illi-knows/shared';
import { checkInWindow } from '../services/checkin.js';

interface LeanPlaceRef {
  _id: Types.ObjectId;
  key: string;
  name: string;
}

export interface LeanEvent {
  _id: Types.ObjectId;
  banner?: { version?: string | null } | null;
  thumbnail?: { version?: string | null } | null;
  title: string;
  description?: string | null;
  descriptionHtml?: string | null;
  category: string;
  startsAt: Date;
  endsAt: Date;
  location?: {
    kind?: string | null;
    place?: LeanPlaceRef | Types.ObjectId | null;
    detail?: string | null;
    text?: string | null;
    zoomUrl?: string | null;
  } | null;
  host: { name: string; organization?: Types.ObjectId | null };
  createdBy?: Types.ObjectId | null;
  price?: { isFree?: boolean | null; amountCents?: number | null; note?: string | null } | null;
  freeFood?: boolean | null;
  source?: { kind?: string | null; handle?: string | null; url?: string | null } | null;
  status: string;
  publishedAt?: Date | null;
  stats?: { goingCount?: number | null } | null;
  checkIn?: { enabled?: boolean | null; openedAt?: Date | null } | null;
}

export interface LeanRsvp {
  event: Types.ObjectId;
  going?: boolean | null;
  anonymous?: boolean | null;
  inCalendar?: boolean | null;
  reminder?: string | null;
  checkedInAt?: Date | null;
}

export interface LeanPlace {
  _id: Types.ObjectId;
  key: string;
  name: string;
  kind?: string | null;
  geo: { coordinates: number[] };
  outline?: { coordinates?: number[][][] } | null;
}

function isPlaceRef(p: unknown): p is LeanPlaceRef {
  return !!p && typeof p === 'object' && 'key' in p && 'name' in p;
}

export function toViewer(r: LeanRsvp | undefined | null): ViewerRsvpDTO | null {
  if (!r) return null;
  return {
    going: r.going ?? false,
    anonymous: r.anonymous ?? false,
    inCalendar: r.inCalendar ?? false,
    reminder: (r.reminder ?? 'none') as Reminder,
    checkedIn: !!r.checkedInAt
  };
}

export function toEventSummary(e: LeanEvent, viewer: ViewerRsvpDTO | null = null): EventSummaryDTO {
  const p = e.location?.place;
  const place: PlaceRefDTO | null = isPlaceRef(p) ? { id: String(p._id), key: p.key, name: p.name } : null;
  return {
    id: String(e._id),
    title: e.title,
    ...(e.banner?.version ? { bannerVersion: e.banner.version } : {}),
    ...(e.thumbnail?.version ? { thumbnailVersion: e.thumbnail.version } : {}),
    category: e.category as Category,
    startsAt: e.startsAt.toISOString(),
    endsAt: e.endsAt.toISOString(),
    place,
    locationText: e.location?.text ?? place?.name ?? '',
    locationDetail: e.location?.detail ?? null,
    ...(e.location?.kind ? { locationType: e.location.kind as EventLocationType } : {}),
    host: { name: e.host.name, organizationId: e.host.organization ? String(e.host.organization) : null },
    price: {
      isFree: e.price?.isFree ?? true,
      amountCents: e.price?.amountCents ?? null,
      note: e.price?.note ?? null
    },
    freeFood: !!e.freeFood,
    source: { kind: (e.source?.kind ?? 'organizer') as SourceKind, handle: e.source?.handle ?? null, url: e.source?.url ?? null },
    goingCount: e.stats?.goingCount ?? 0,
    viewer
  };
}

export function toEventDetail(e: LeanEvent, viewer: ViewerRsvpDTO | null = null, viewerIsOrganizer = false): EventDetailDTO {
  const zoomUrl = e.status === 'published' && viewer?.going && e.location?.kind === 'online' ? e.location.zoomUrl : undefined;
  return {
    ...toEventSummary(e, viewer),
    ...(zoomUrl ? { zoomUrl } : {}),
    description: e.description ?? '',
    ...(e.descriptionHtml ? { descriptionHtml: e.descriptionHtml } : {}),
    status: e.status as EventStatus,
    publishedAt: e.publishedAt ? e.publishedAt.toISOString() : null,
    checkIn: (() => {
      const w = checkInWindow(e);
      return { enabled: !!e.checkIn?.enabled, opensAt: w.opensAt.toISOString(), closesAt: w.closesAt.toISOString() };
    })(),
    viewerIsOrganizer
  };
}

export function toPlace(p: LeanPlace): PlaceDTO {
  return {
    id: String(p._id),
    key: p.key,
    name: p.name,
    kind: (p.kind ?? 'building') as PlaceKind,
    center: [p.geo.coordinates[0] ?? 0, p.geo.coordinates[1] ?? 0],
    outline: p.outline?.coordinates?.[0]?.map(([lon, lat]) => [lon ?? 0, lat ?? 0] as [number, number]) ?? null
  };
}
