/**
 * Removes the sample data the seed script created, and keeps everything real:
 *
 * - Kept: events from the extractor's feeds (OneIllinois, the campus calendar), events and tips entered
 *   by real people (any account not on the seed's example.edu domain), their RSVPs, the campus places,
 *   and organizations that have a real member or host a kept event.
 * - Removed: every other event, the RSVPs on them, the example.edu accounts (fake students and the demo
 *   personas), sample organizations, and sample sources.
 *
 * Prints what it would remove. With --apply it first writes everything it removes to a JSON backup in
 * api/backups/ (ignored by git), then deletes it. Run with:
 *   npm run remove-sample-data -w @illi-knows/api [-- --apply]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Types } from 'mongoose';
import { loadConfig } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { Event, Organization, Rsvp, Source, User } from '../models/index.js';
import { FAKE_EMAIL_DOMAIN } from '../seed/data.js';

/** Feeds the extractor sends to. Their events are real. */
const REAL_FEEDS = ['OneIllinois', 'Illinois campus calendar'];

const apply = process.argv.includes('--apply');
const config = loadConfig();
await connectDb(config.MONGODB_URI);

const ids = (docs: { _id: Types.ObjectId }[]) => docs.map(d => d._id);
const fakeDomain = new RegExp(`@${FAKE_EMAIL_DOMAIN.replace('.', '\\.')}$`, 'i');

const fakeUsers = await User.find({ email: fakeDomain }).lean();
const realUsers = await User.find({ email: { $not: fakeDomain } }).select('_id').lean();
const realFeeds = await Source.find({ name: { $in: REAL_FEEDS } }).select('_id').lean();

const keepEventFilter = { $or: [{ 'source.feed': { $in: ids(realFeeds) } }, { createdBy: { $in: ids(realUsers) } }] };
const sampleEvents = await Event.find({ $nor: [keepEventFilter] }).lean();
const keptEvents = await Event.find(keepEventFilter).select('_id host.organization source.feed').lean();

const sampleEventIds = ids(sampleEvents);
const rsvpFilter = { $or: [{ event: { $in: sampleEventIds } }, { user: { $in: ids(fakeUsers) } }] };
const sampleRsvps = await Rsvp.find(rsvpFilter).lean();
const realPeoplesRsvps = sampleRsvps.filter(r => realUsers.some(u => u._id.equals(r.user)));

const keptOrgIds = new Set(keptEvents.map(e => e.host?.organization && String(e.host.organization)).filter(Boolean));
const orgs = await Organization.find().lean();
const sampleOrgs = orgs.filter(
  o => !keptOrgIds.has(String(o._id)) && !(o.members ?? []).some(m => realUsers.some(u => u._id.equals(m.user)))
);
const keptSourceIds = new Set(keptEvents.map(e => e.source?.feed && String(e.source.feed)).filter(Boolean));
for (const f of realFeeds) keptSourceIds.add(String(f._id));
const sampleSources = (await Source.find().lean()).filter(s => !keptSourceIds.has(String(s._id)));

const byStatus = new Map<string, number>();
for (const e of sampleEvents) byStatus.set(e.status, (byStatus.get(e.status) ?? 0) + 1);
console.log(`${apply ? 'Removing' : 'Would remove'}:`);
console.log(`  ${sampleEvents.length} sample events (${[...byStatus].map(([s, n]) => `${n} ${s}`).join(', ')})`);
console.log(`  ${sampleRsvps.length} RSVPs on them or by sample accounts (${realPeoplesRsvps.length} by real accounts, on sample events)`);
console.log(`  ${fakeUsers.length} sample accounts (@${FAKE_EMAIL_DOMAIN}, including the 3 demo personas)`);
console.log(`  ${sampleOrgs.length} sample organizations: ${sampleOrgs.map(o => o.name).join(', ')}`);
console.log(`  ${sampleSources.length} sample sources: ${sampleSources.map(s => s.name).join(', ')}`);
console.log('Keeping:');
console.log(`  ${keptEvents.length} events (from ${REAL_FEEDS.join(' and ')}, or entered by real accounts)`);
console.log(`  ${realUsers.length} real accounts, ${orgs.length - sampleOrgs.length} organizations, and all campus places`);
console.log('Sample events by title (first 40):');
for (const t of [...new Set(sampleEvents.map(e => e.title))].slice(0, 40)) console.log(`  - ${t}`);

if (apply) {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../../backups');
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `sample-data-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ events: sampleEvents, rsvps: sampleRsvps, users: fakeUsers, organizations: sampleOrgs, sources: sampleSources }, null, 1));
  console.log(`Backup written to ${file}`);

  await Rsvp.deleteMany({ _id: { $in: ids(sampleRsvps) } });
  await Event.deleteMany({ _id: { $in: sampleEventIds } });
  await Organization.deleteMany({ _id: { $in: ids(sampleOrgs) } });
  await Organization.updateMany({}, { $pull: { members: { user: { $in: ids(fakeUsers) } } } });
  await User.deleteMany({ _id: { $in: ids(fakeUsers) } });
  await Source.deleteMany({ _id: { $in: ids(sampleSources) } });
  console.log('Done.');
} else {
  console.log('Nothing removed. Run again with --apply to remove it (a backup is written first).');
}

await disconnectDb();
