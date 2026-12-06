import { randomUUID } from 'node:crypto';
import { raw, type Request as ExpressRequest, type RequestHandler } from 'express';
import type { Types } from 'mongoose';
import sharp from 'sharp';
import { DESCRIPTION_IMAGE_LIMIT } from '@illi-knows/shared';
import { DESCRIPTION_IMAGE_ID, descriptionImageIds } from '../lib/eventDescription.js';
import { HttpError } from '../lib/errors.js';
import { Event } from '../models/index.js';

export const BANNER_UPLOAD_LIMIT = 2_000_000;
export const BANNER_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const STORED_LIMIT = 250_000;
const MAX_INPUT_PIXELS = 24_000_000;
const ENCODING_PASSES = [
  { size: 1600, quality: 82 },
  { size: 1600, quality: 65 },
  { size: 1200, quality: 65 },
  { size: 800, quality: 60 },
  { size: 480, quality: 55 }
];

function imageFormat(bytes: Buffer): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export async function compressBanner(bytes: unknown, square = false): Promise<Buffer> {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new HttpError(400, 'invalid_banner', 'Choose a JPEG, PNG, or WebP image.');
  }
  if (bytes.length > BANNER_UPLOAD_LIMIT) throw new HttpError(413, 'payload_too_large', 'Choose a banner under 2 MB.');
  const format = imageFormat(bytes);
  if (!format) throw new HttpError(400, 'invalid_banner', 'Choose a JPEG, PNG, or WebP image.');

  try {
    const image = sharp(bytes, { autoOrient: true, limitInputPixels: MAX_INPUT_PIXELS });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) > 1) {
      throw new HttpError(400, 'invalid_banner', 'Choose a still JPEG, PNG, or WebP image.');
    }

    for (const { size, quality } of ENCODING_PASSES) {
      const edge = square ? Math.min(size, 480, metadata.width, metadata.height) : size;
      const compressed = await image.clone()
        .resize({ width: edge, height: edge, fit: square ? 'cover' : 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
      if (compressed.length <= STORED_LIMIT) return compressed;
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'invalid_banner', 'This image could not be processed. Choose a different image.');
  }
  throw new HttpError(400, 'invalid_banner', 'This image could not be compressed to 250 KB. Choose a different image.');
}

const EVENT_FIELDS_LIMIT = 100_000;

function readUpload(type: string | string[], limit: number, oversize: string): RequestHandler {
  const parseUpload = raw({ type, limit, inflate: false });
  return (req, res, next) => parseUpload(req, res, (err?: { type?: string }) => {
    if (err?.type === 'entity.too.large') {
      return next(new HttpError(413, 'payload_too_large', oversize));
    }
    if (err?.type === 'encoding.unsupported') {
      return next(new HttpError(415, 'invalid_banner', 'Send the image as an uncompressed request body.'));
    }
    next(err);
  });
}

export const readBanner = readUpload(BANNER_MEDIA_TYPES, BANNER_UPLOAD_LIMIT, 'Choose a banner under 2 MB.');
export const readEventUpload = readUpload(
  'multipart/form-data',
  (2 + DESCRIPTION_IMAGE_LIMIT) * BANNER_UPLOAD_LIMIT + EVENT_FIELDS_LIMIT + 8192,
  'The event upload is too large. Each image must be 2 MB or smaller.'
);

function imageError(message: string, status = 400): HttpError {
  return new HttpError(status, 'invalid_description_image', message, { descriptionHtml: [message] });
}

export async function eventWithImages(req: ExpressRequest): Promise<{ fields: unknown; image?: File; thumbnail?: File; descriptionFiles: Map<string, File> }> {
  const descriptionFiles = new Map<string, File>();
  const contentType = req.get('Content-Type');
  if (!contentType || !req.is('multipart/form-data')) return { fields: req.body, descriptionFiles };
  if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'invalid_banner', 'The banner upload was empty.');
  let form: FormData;
  try {
    form = await new Request('http://localhost', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: new Uint8Array(req.body)
    }).formData();
  } catch {
    throw new HttpError(400, 'invalid_banner', 'The banner upload could not be read.');
  }
  const fields = form.get('event');
  const image = form.get('banner');
  const thumbnail = form.get('thumbnail');
  if (typeof fields !== 'string') throw new HttpError(400, 'invalid_request', 'The event details were missing.');
  if (Buffer.byteLength(fields) > EVENT_FIELDS_LIMIT) throw new HttpError(413, 'payload_too_large', 'The event details are too large.');
  if (image !== null && (!(image instanceof File) || !BANNER_MEDIA_TYPES.includes(image.type))) {
    throw new HttpError(400, 'invalid_banner', 'Choose a JPEG, PNG, or WebP image.');
  }
  if (image && image.size > BANNER_UPLOAD_LIMIT) throw new HttpError(413, 'payload_too_large', 'Choose a banner under 2 MB.');
  if (thumbnail !== null && (!(thumbnail instanceof File) || !BANNER_MEDIA_TYPES.includes(thumbnail.type))) {
    throw thumbnailError('Choose a JPEG, PNG, or WebP thumbnail.');
  }
  if (thumbnail && thumbnail.size > BANNER_UPLOAD_LIMIT) throw thumbnailError('Choose a thumbnail under 2 MB.', 413);
  for (const [name, file] of form.entries()) {
    if (!name.startsWith('description-image-')) continue;
    const id = name.slice('description-image-'.length);
    if (!DESCRIPTION_IMAGE_ID.test(id) || descriptionFiles.has(id) || !(file instanceof File) || !BANNER_MEDIA_TYPES.includes(file.type)) {
      throw imageError('Choose a JPEG, PNG, or WebP for each description image.');
    }
    if (file.size > BANNER_UPLOAD_LIMIT) throw imageError('Each description image must be 2 MB or smaller.', 413);
    descriptionFiles.set(id, file);
    if (descriptionFiles.size > DESCRIPTION_IMAGE_LIMIT) throw imageError(`Use up to ${DESCRIPTION_IMAGE_LIMIT} description images.`);
  }
  try {
    return { fields: JSON.parse(fields), image: image ?? undefined, thumbnail: thumbnail ?? undefined, descriptionFiles };
  } catch {
    throw new HttpError(400, 'invalid_json', 'The event details were not valid JSON.');
  }
}

export async function makeBanner(bytes: unknown) {
  return { version: randomUUID(), mediaType: 'image/webp' as const, data: await compressBanner(bytes) };
}

function thumbnailError(message: string, status = 400): HttpError {
  return new HttpError(status, 'invalid_thumbnail', message, { thumbnail: [message] });
}

export async function makeThumbnail(file: File) {
  try {
    const data = await compressBanner(Buffer.from(await file.arrayBuffer()), true);
    return { version: randomUUID(), mediaType: 'image/webp' as const, data };
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    throw thumbnailError(error.message.replace(/banner/g, 'thumbnail'), error.status);
  }
}

export async function prepareDescriptionImages(html: string | null, files: Map<string, File>, eventId?: Types.ObjectId) {
  const references = descriptionImageIds(html);
  if (references.length > DESCRIPTION_IMAGE_LIMIT) throw imageError(`Use up to ${DESCRIPTION_IMAGE_LIMIT} description images.`);
  const ids = [...new Set(references)];
  if (!ids.length) return [];
  const hasExisting = ids.some(id => !files.has(id));
  const existing = eventId && hasExisting
    ? await Event.findById(eventId).select('+descriptionImages.data')
    : null;
  const images: { id: string; data: Buffer }[] = [];
  // Decode one image at a time to limit memory use on the API server.
  for (const id of ids) {
    const file = files.get(id);
    if (file) {
      try {
        images.push({ id, data: await compressBanner(Buffer.from(await file.arrayBuffer())) });
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        throw imageError('A description image could not be processed. Remove it or choose another image.', err.status);
      }
    } else {
      const saved = existing?.descriptionImages?.find(image => image.id === id);
      if (!saved?.data) throw imageError('A description image is missing. Remove it or choose the file again.');
      images.push({ id, data: saved.data });
    }
  }
  return images;
}
