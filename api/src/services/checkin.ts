import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Types } from 'mongoose';
import { CHECKIN_CLOSES_AFTER_MINUTES, CHECKIN_OPENS_BEFORE_MINUTES, CHECKIN_QR_SECONDS, type CheckInInput } from '@illi-knows/shared';
import { HttpError, notFound } from '../lib/errors.js';
import { Event, Rsvp, type UserDoc } from '../models/index.js';
import { refreshEventStats } from './rsvps.js';

const MINUTE = 60_000;
/** No 0/O, 1/I/L, so codes are easy to read off a screen. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const newCode = (length = 5) => Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
export const newSecret = () => randomBytes(18).toString('base64url');

/** Fresh code and secret for turning check-in on. */
export const checkInKeys = () => ({ 'checkIn.code': newCode(), 'checkIn.secret': newSecret() });

export interface CheckInWindowSource {
  startsAt: Date;
  endsAt: Date;
  checkIn?: { openedAt?: Date | null } | null;
}

/** Opens 30 minutes before the start (or whenever the organizer opened it), closes 30 minutes after the end. */
export function checkInWindow(e: CheckInWindowSource): { opensAt: Date; closesAt: Date } {
  const scheduled = new Date(e.startsAt.getTime() - CHECKIN_OPENS_BEFORE_MINUTES * MINUTE);
  const opened = e.checkIn?.openedAt;
  return {
    opensAt: opened && opened < scheduled ? opened : scheduled,
    closesAt: new Date(e.endsAt.getTime() + CHECKIN_CLOSES_AFTER_MINUTES * MINUTE)
  };
}

const slot = (at: Date) => Math.floor(at.getTime() / (CHECKIN_QR_SECONDS * 1000));

function tokenForSlot(eventId: string, secret: string, s: number): string {
  return createHmac('sha256', secret).update(`${eventId}:${s}`).digest('base64url').slice(0, 16);
}

/** The token in the QR code right now. */
export const qrToken = (eventId: string, secret: string, at = new Date()) => tokenForSlot(eventId, secret, slot(at));

/** Accepts this minute's token and the previous one, so a scan just after it changes still works. */
export function validToken(eventId: string, secret: string, token: string, at = new Date()): boolean {
  const given = Buffer.from(token);
  return [slot(at), slot(at) - 1].some(s => {
    const expected = Buffer.from(tokenForSlot(eventId, secret, s));
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });

/**
 * Checks a student in. Works with the code read out at the door or the token from the QR code.
 * Someone without an RSVP gets one (a walk-in), using their usual anonymity setting.
 */
export async function checkIn(user: UserDoc, eventId: Types.ObjectId, input: CheckInInput, now = new Date()): Promise<void> {
  const e = await Event.findOne({ _id: eventId, status: 'published' }).select('+checkIn.secret startsAt endsAt checkIn.enabled checkIn.code checkIn.openedAt').lean();
  if (!e) throw notFound('Event not found.');
  if (!e.checkIn?.enabled || !e.checkIn.secret) throw new HttpError(409, 'checkin_off', "The organizer hasn't turned on check-in for this event.");
  const { opensAt, closesAt } = checkInWindow(e);
  if (now < opensAt) throw new HttpError(409, 'checkin_not_open', `Check-in opens at ${timeFmt.format(opensAt).replace(' AM', ' am').replace(' PM', ' pm')}.`);
  if (now > closesAt) throw new HttpError(409, 'checkin_closed', 'Check-in for this event has closed.');

  const id = String(eventId);
  const codeOk = !!input.code && input.code.trim().toUpperCase().replace(/\s+/g, '') === e.checkIn.code;
  const tokenOk = !!input.token && validToken(id, e.checkIn.secret, input.token, now);
  if (!codeOk && !tokenOk) {
    if (input.token && !input.code) throw new HttpError(400, 'bad_token', 'That QR code has expired. Scan the code on the screen again, or type the short code.');
    throw new HttpError(400, 'bad_code', "That code doesn't match. Check the code at the door.", { code: ["That code doesn't match. Check the code at the door."] });
  }

  const existing = await Rsvp.findOne({ user: user._id, event: eventId });
  if (existing) {
    if (!existing.checkedInAt || !existing.going) {
      existing.going = true;
      existing.cancelledAt = undefined;
      existing.checkedInAt = existing.checkedInAt ?? now;
      await existing.save();
    }
  } else {
    try {
      await Rsvp.create({
        user: user._id,
        event: eventId,
        going: true,
        walkIn: true,
        anonymous: user.preferences?.rsvpAnonymously ?? false,
        checkedInAt: now
      });
    } catch (err) {
      // Two taps at once: the other request already checked them in.
      if (!(err instanceof Error && 'code' in err && (err as { code: unknown }).code === 11000)) throw err;
    }
  }
  await refreshEventStats(eventId);
}
