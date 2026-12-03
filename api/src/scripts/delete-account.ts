/**
 * Deletes one account and everything it made: the events it created (with everyone's RSVPs to them),
 * its own RSVPs (recounting the events they were on), and its organization memberships. Organizations stay.
 *
 * Prints what it would delete. With --apply it first writes it all to a JSON backup in api/backups/
 * (ignored by git), then deletes it. The person's Firebase sign-in isn't touched: if they sign in again,
 * a new, empty account is created.
 *
 *   npm run delete-account -w @illi-knows/api -- <user id> [--apply]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Types } from 'mongoose';
import { loadConfig } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { Event, Organization, Rsvp, User } from '../models/index.js';
import { refreshEventStats } from '../services/rsvps.js';

const apply = process.argv.includes('--apply');
const id = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!id || !Types.ObjectId.isValid(id)) {
  console.error('Give the account id: npm run delete-account -w @illi-knows/api -- <user id> [--apply]');
  process.exit(2);
}

await connectDb(loadConfig().MONGODB_URI);
const user = await User.findById(id).lean();
if (!user) {
  console.error(`No account with id ${id}.`);
  await disconnectDb();
  process.exit(1);
}

const events = await Event.find({ createdBy: user._id }).lean();
const eventIds = events.map(e => e._id);
const rsvps = await Rsvp.find({ $or: [{ user: user._id }, { event: { $in: eventIds } }] }).lean();
const others = rsvps.filter(r => !r.user.equals(user._id)).length;
const orgs = await Organization.countDocuments({ 'members.user': user._id });

console.log(`${apply ? 'Deleting' : 'Would delete'} the account "${user.name}" (${user.roles.join(', ')}):`);
for (const e of events) console.log(`  event: ${e.title} (${e.status})`);
console.log(`  ${rsvps.length} RSVPs (${rsvps.length - others} by this account, ${others} by others on its events)`);
console.log(`  membership in ${orgs} organizations (the organizations stay)`);

if (apply) {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../../backups');
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `account-${id}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ user, events, rsvps }, null, 1));
  console.log(`Backup written to ${file}`);
  await Rsvp.deleteMany({ _id: { $in: rsvps.map(r => r._id) } });
  await Event.deleteMany({ _id: { $in: eventIds } });
  // Other people's events lose this account's RSVP: recount their going and check-in numbers.
  const touched = new Set(rsvps.map(r => String(r.event)).filter(e => !eventIds.some(id => String(id) === e)));
  for (const eventId of touched) await refreshEventStats(new Types.ObjectId(eventId));
  await Organization.updateMany({}, { $pull: { members: { user: user._id } } });
  await User.deleteOne({ _id: user._id });
  console.log('Done.');
} else {
  console.log('Nothing deleted. Run again with --apply to delete it (a backup is written first).');
}

await disconnectDb();
