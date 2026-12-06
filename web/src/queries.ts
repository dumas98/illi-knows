import { useCallback } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApproveAllResultDTO,
  AttendeesDTO,
  CheckInInput,
  CheckInStatusDTO,
  CampusBasemap,
  EventDetailDTO,
  EventInput,
  EventSummaryDTO,
  EventsQuery,
  FeedQueueDTO,
  InsightsDTO,
  OrganizerEventDTO,
  Page,
  PlaceDTO,
  PlannerDTO,
  ReviewDecisionInput,
  ReviewItemDTO,
  ReviewCheck,
  ReviewQueueDTO,
  ReviewTab,
  RsvpUpdate,
  SourceSummaryDTO,
  TipInput
} from '@illi-knows/shared';
import { useAuth } from './auth/context';
import { api, loadDescriptionImage, loadEventArtwork, query, saveEventWithImages } from './lib/api';

export function usePlaces() {
  return useQuery({
    queryKey: ['places'],
    queryFn: ({ signal }) => api<PlaceDTO[]>('/api/places', { signal }),
    staleTime: 60 * 60_000
  });
}

export function useEvents(params: EventsQuery) {
  const { me } = useAuth();
  return useQuery({
    queryKey: ['events', params, me?.id ?? null],
    queryFn: ({ signal }) => api<Page<EventSummaryDTO>>(`/api/events${query({ ...params })}`, { signal }),
    staleTime: 60_000
  });
}

/** Paged list for "Show more". */
export function useEventPages(params: EventsQuery, enabled = true) {
  const { me } = useAuth();
  return useInfiniteQuery({
    queryKey: ['events', 'pages', params, me?.id ?? null],
    queryFn: ({ signal, pageParam }) =>
      api<Page<EventSummaryDTO>>(`/api/events${query({ ...params, cursor: pageParam ?? undefined })}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: last => last.nextCursor,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    enabled
  });
}

const ALL_EVENTS_CAP = 500;

/** Every matching event, following the cursor (for the map and the week grid). */
export function useAllEvents(params: EventsQuery, enabled = true) {
  const { me } = useAuth();
  return useQuery({
    queryKey: ['events', 'all', params, me?.id ?? null],
    queryFn: async ({ signal }) => {
      const items: EventSummaryDTO[] = [];
      let cursor: string | null = null;
      do {
        const page: Page<EventSummaryDTO> = await api<Page<EventSummaryDTO>>(
          `/api/events${query({ ...params, limit: 100, cursor: cursor ?? undefined })}`,
          { signal }
        );
        items.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor && items.length < ALL_EVENTS_CAP);
      return { items, truncated: !!cursor };
    },
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    enabled
  });
}

export function useEvent(id: string | undefined) {
  const { me } = useAuth();
  return useQuery({
    queryKey: ['event', id, me?.id ?? null],
    queryFn: ({ signal }) => api<EventDetailDTO>(`/api/events/${id}`, { signal }),
    enabled: !!id,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2
  });
}

export function useEventBanner(id: string | undefined, version: string | undefined) {
  return useEventArtwork(id, version, 'banner');
}

export function useEventArtwork(id: string | undefined, version: string | undefined, kind: 'banner' | 'thumbnail') {
  const { me } = useAuth();
  return useQuery({
    queryKey: [`event-${kind}`, id, version, me?.id ?? null],
    queryFn: ({ signal }) => loadEventArtwork(id!, kind, signal),
    enabled: !!id && !!version,
    retry: false
  });
}

export function useDescriptionImage(eventId: string | undefined, imageId: string, staged?: File) {
  const { me } = useAuth();
  return useQuery({
    queryKey: ['description-image', eventId, imageId, me?.id ?? null],
    queryFn: ({ signal }) => loadDescriptionImage(eventId!, imageId, signal),
    enabled: !!eventId && !!imageId && !staged,
    retry: false
  });
}

export function useImageSource(blob: Blob | undefined) {
  return useCallback((img: HTMLImageElement | null) => {
    if (!img || !blob) return;
    const source = URL.createObjectURL(blob);
    img.src = source;
    return () => {
      img.removeAttribute('src');
      URL.revokeObjectURL(source);
    };
  }, [blob]);
}

export function useBasemap() {
  return useQuery({
    queryKey: ['basemap'],
    queryFn: async ({ signal }) => {
      const res = await fetch('/map/campus-basemap.json', { signal });
      if (!res.ok) throw new Error('Could not load the campus map.');
      return (await res.json()) as CampusBasemap;
    },
    staleTime: Infinity
  });
}

export function useAttendees(id: string | undefined) {
  const { me } = useAuth();
  return useInfiniteQuery({
    queryKey: ['attendees', id, me?.id ?? null],
    queryFn: ({ signal, pageParam }) =>
      api<AttendeesDTO>(`/api/events/${id}/attendees${query({ limit: 20, cursor: pageParam })}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: last => last.nextCursor,
    enabled: !!id
  });
}

export function usePlanner() {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['planner', me?.id ?? null],
    queryFn: ({ signal }) => api<PlannerDTO>('/api/me/planner', { signal }),
    enabled: status === 'signed-in'
  });
}

export function useRsvp(id: string) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const done = (detail: EventDetailDTO) => {
    qc.setQueryData(['event', id, me?.id ?? null], detail);
    void qc.invalidateQueries({ queryKey: ['events'] });
    void qc.invalidateQueries({ queryKey: ['planner'] });
    void qc.invalidateQueries({ queryKey: ['attendees', id] });
  };
  const update = useMutation({
    mutationFn: (change: RsvpUpdate) => api<EventDetailDTO>(`/api/events/${id}/rsvp`, { method: 'PUT', body: change }),
    onSuccess: done
  });
  const cancel = useMutation({
    mutationFn: () => api<EventDetailDTO>(`/api/events/${id}/rsvp`, { method: 'DELETE' }),
    onSuccess: done
  });
  return { update, cancel };
}

export function useOrganizerEvents() {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['organizer', 'events', me?.id ?? null],
    queryFn: ({ signal }) => api<OrganizerEventDTO[]>('/api/organizer/events', { signal }),
    enabled: status === 'signed-in'
  });
}

export function useOrganizerEvent(id: string | undefined) {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['organizer', 'event', id, me?.id ?? null],
    queryFn: ({ signal }) => api<OrganizerEventDTO>(`/api/organizer/events/${id}`, { signal }),
    enabled: status === 'signed-in' && !!id,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2
  });
}

export function useInsights(id: string | undefined) {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['organizer', 'insights', id, me?.id ?? null],
    queryFn: ({ signal }) => api<InsightsDTO>(`/api/organizer/events/${id}/insights`, { signal }),
    enabled: status === 'signed-in' && !!id
  });
}

/** Anything an organizer change can affect: their lists, public lists, event pages, planners, and roles. */
function invalidateAfterOrganizerChange(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ['organizer', 'events', 'event', 'planner', 'me']) void qc.invalidateQueries({ queryKey: [key] });
}

type EventFiles = { banner?: File; thumbnail?: File; descriptionImages: [string, File][] };

export function useSaveEvent(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ input, banner, thumbnail, descriptionImages, removeBanner, removeThumbnail }: { input: EventInput; removeBanner?: boolean; removeThumbnail?: boolean } & EventFiles) => {
      const path = id ? `/api/organizer/events/${id}` : '/api/organizer/events';
      const method = id ? 'PUT' : 'POST';
      const body = {
        ...input,
        ...(id && removeBanner ? { removeBanner: true } : {}),
        ...(id && removeThumbnail ? { removeThumbnail: true } : {})
      };
      if (banner || thumbnail || descriptionImages.length) return saveEventWithImages<OrganizerEventDTO>(path, method, body, { banner, thumbnail, descriptionImages });
      return api<OrganizerEventDTO>(path, { method, body });
    },
    onSuccess: (_event, { banner, thumbnail, removeBanner, removeThumbnail }) => {
      invalidateAfterOrganizerChange(qc);
      if (banner || thumbnail || removeBanner || removeThumbnail) void qc.invalidateQueries({ queryKey: ['review'] });
    }
  });
}

export function useDeleteEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/api/organizer/events/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidateAfterOrganizerChange(qc)
  });
}

const isAdmin = (roles: readonly string[] | undefined) => !!roles?.includes('admin');

export function useReviewQueue(tab: ReviewTab, check: ReviewCheck = 'all') {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['review', 'queue', tab, check, me?.id ?? null],
    queryFn: ({ signal }) => api<ReviewQueueDTO>(`/api/review/queue${query({ tab, check: check === 'all' ? undefined : check })}`, { signal }),
    enabled: status === 'signed-in' && isAdmin(me?.roles),
    placeholderData: keepPreviousData
  });
}

export function useSources() {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['review', 'sources', me?.id ?? null],
    queryFn: ({ signal }) => api<SourceSummaryDTO[]>('/api/review/sources', { signal }),
    enabled: status === 'signed-in' && isAdmin(me?.roles)
  });
}

export function useReviewDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: ReviewDecisionInput & { id: string }) =>
      api<ReviewItemDTO>(`/api/review/events/${id}/decision`, { method: 'POST', body: input }),
    onSuccess: () => {
      for (const key of ['review', 'events', 'event', 'organizer', 'planner']) void qc.invalidateQueries({ queryKey: [key] });
    }
  });
}

export function useFeedQueue() {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['review', 'feeds', me?.id ?? null],
    queryFn: ({ signal }) => api<FeedQueueDTO[]>('/api/review/feeds', { signal }),
    enabled: status === 'signed-in' && isAdmin(me?.roles)
  });
}

const REVIEW_KEYS = ['review', 'events', 'event', 'organizer', 'planner'];

/** Publishes every ready listing from one feed. */
export function useApproveAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (feedId: string) => api<ApproveAllResultDTO>(`/api/review/feeds/${feedId}/approve-all`, { method: 'POST' }),
    onSuccess: () => {
      for (const key of REVIEW_KEYS) void qc.invalidateQueries({ queryKey: [key] });
    }
  });
}

/** Undo for a batch approval: moves those listings back to pending. */
export function useBulkReopen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api<{ reopened: number }>('/api/review/reopen', { method: 'POST', body: { ids } }),
    onSuccess: () => {
      for (const key of REVIEW_KEYS) void qc.invalidateQueries({ queryKey: [key] });
    }
  });
}

export function useAddTip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ input, banner, thumbnail, descriptionImages }: { input: TipInput } & EventFiles) => {
      const path = '/api/review/tips';
      if (banner || thumbnail || descriptionImages.length) return saveEventWithImages<ReviewItemDTO>(path, 'POST', input, { banner, thumbnail, descriptionImages });
      return api<ReviewItemDTO>(path, { method: 'POST', body: input });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['review'] })
  });
}

/** The organizer's check-in screen. Polls so the QR code and the counts stay current. */
export function useCheckInStatus(id: string | undefined) {
  const { me, status } = useAuth();
  return useQuery({
    queryKey: ['organizer', 'checkin', id, me?.id ?? null],
    queryFn: ({ signal }) => api<CheckInStatusDTO>(`/api/organizer/events/${id}/checkin`, { signal }),
    enabled: status === 'signed-in' && !!id,
    refetchInterval: q => (q.state.data?.enabled ? (q.state.data.refreshInSeconds || 15) * 1000 : false),
    refetchIntervalInBackground: false,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2
  });
}

export function useCheckInSettings(id: string) {
  const qc = useQueryClient();
  const { me } = useAuth();
  return useMutation({
    mutationFn: (body: { enabled?: boolean; openNow?: true; newCode?: true }) =>
      api<CheckInStatusDTO>(`/api/organizer/events/${id}/checkin`, { method: 'PUT', body }),
    onSuccess: data => {
      qc.setQueryData(['organizer', 'checkin', id, me?.id ?? null], data);
      for (const key of ['organizer', 'event']) void qc.invalidateQueries({ queryKey: [key] });
    }
  });
}

/** A student checking in with the door code or the QR token. */
export function useCheckIn(id: string) {
  const qc = useQueryClient();
  const { me } = useAuth();
  return useMutation({
    mutationFn: (input: CheckInInput) => api<EventDetailDTO>(`/api/events/${id}/checkin`, { method: 'POST', body: input }),
    onSuccess: detail => {
      qc.setQueryData(['event', id, me?.id ?? null], detail);
      for (const key of ['events', 'planner', 'attendees']) void qc.invalidateQueries({ queryKey: [key] });
    }
  });
}
