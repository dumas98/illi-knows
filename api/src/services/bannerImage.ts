import { randomUUID } from 'node:crypto';
import { raw, type Request as ExpressRequest, type RequestHandler } from 'express';
import sharp from 'sharp';
import { HttpError } from '../lib/errors.js';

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

export async function compressBanner(bytes: unknown): Promise<Buffer> {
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
      const compressed = await image.clone()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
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

function readUpload(type: string | string[], limit: number): RequestHandler {
  const parseUpload = raw({ type, limit, inflate: false });
  return (req, res, next) => parseUpload(req, res, (err?: { type?: string }) => {
    if (err?.type === 'entity.too.large') {
      return next(new HttpError(413, 'payload_too_large', 'Choose a banner under 2 MB.'));
    }
    if (err?.type === 'encoding.unsupported') {
      return next(new HttpError(415, 'invalid_banner', 'Send the image as an uncompressed request body.'));
    }
    next(err);
  });
}

export const readBanner = readUpload(BANNER_MEDIA_TYPES, BANNER_UPLOAD_LIMIT);
export const readEventUpload = readUpload('multipart/form-data', BANNER_UPLOAD_LIMIT + EVENT_FIELDS_LIMIT + 8192);

export async function eventWithBanner(req: ExpressRequest): Promise<{ fields: unknown; image?: File }> {
  const contentType = req.get('Content-Type');
  if (!contentType || !req.is('multipart/form-data')) return { fields: req.body };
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
  if (typeof fields !== 'string') throw new HttpError(400, 'invalid_request', 'The event details were missing.');
  if (Buffer.byteLength(fields) > EVENT_FIELDS_LIMIT) throw new HttpError(413, 'payload_too_large', 'The event details are too large.');
  if (!(image instanceof File) || !BANNER_MEDIA_TYPES.includes(image.type)) {
    throw new HttpError(400, 'invalid_banner', 'Choose a JPEG, PNG, or WebP image.');
  }
  if (image.size > BANNER_UPLOAD_LIMIT) throw new HttpError(413, 'payload_too_large', 'Choose a banner under 2 MB.');
  try {
    return { fields: JSON.parse(fields), image };
  } catch {
    throw new HttpError(400, 'invalid_json', 'The event details were not valid JSON.');
  }
}

export async function makeBanner(bytes: unknown) {
  return { version: randomUUID(), mediaType: 'image/webp' as const, data: await compressBanner(bytes) };
}
