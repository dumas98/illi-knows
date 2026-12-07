import { CAMPUS_EMAIL_DOMAIN, DEMO_HEADER, GRADER_EMAIL_DOMAIN, type ApiErrorBody, type EventInput, type OrganizerEventDTO, type TipInput } from '@illi-knows/shared';
import { getDemoPersona } from './demo';
import { auth } from './firebase';

export const API_URL = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Field name → messages, when the API rejected a form. */
  readonly fields: Record<string, string[]>;

  constructor(status: number, code: string, message: string, fields: Record<string, string[]> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function canUseAccount(email: string | null | undefined): boolean {
  const lower = email?.toLowerCase();
  return !!lower && (lower.endsWith('@' + CAMPUS_EMAIL_DOMAIN) || lower.endsWith('@' + GRADER_EMAIL_DOMAIN));
}

async function authHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !canUseAccount(user.email)) {
    const persona = getDemoPersona();
    return persona ? { [DEMO_HEADER]: persona } : {};
  }
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

async function request(path: string, init: Omit<RequestInit, 'headers'> & { headers: Record<string, string> }): Promise<Response> {
  const headers = { ...init.headers, ...(await authHeader()) };
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network', "Can't reach the server. Check your connection and try again.");
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    const details = body?.error.details;
    const fields = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, string[]>) : {};
    throw new ApiError(res.status, body?.error.code ?? 'http_error', body?.error.message ?? `Request failed (${res.status}).`, fields);
  }
  return res;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await request(path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal
  });
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function loadEventArtwork(id: string, kind: 'banner' | 'thumbnail', signal?: AbortSignal): Promise<Blob> {
  const res = await request(`/api/events/${id}/${kind}`, { headers: { Accept: 'image/webp' }, signal });
  return res.blob();
}

export async function loadDescriptionImage(eventId: string, imageId: string, signal?: AbortSignal): Promise<Blob> {
  const path = `/api/events/${encodeURIComponent(eventId)}/description-images/${encodeURIComponent(imageId)}`;
  return (await request(path, { headers: { Accept: 'image/webp' }, signal })).blob();
}

export async function saveEventWithImages<T extends OrganizerEventDTO>(
  path: string,
  method: 'POST' | 'PUT',
  input: EventInput | TipInput,
  { banner, thumbnail, descriptionImages }: { banner?: File; thumbnail?: File; descriptionImages: [string, File][] }
): Promise<T> {
  const body = new FormData();
  body.set('event', JSON.stringify(input));
  if (banner) body.set('banner', banner);
  if (thumbnail) body.set('thumbnail', thumbnail);
  for (const [id, file] of descriptionImages) body.set(`description-image-${id}`, file);
  const res = await request(path, { method, headers: { Accept: 'application/json' }, body });
  return (await res.json()) as T;
}

export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}
