/**
 * Gives an account an RSVP with a reminder that is already due, so the next reminder run emails it.
 * Use it to check that email sending works: npm run test-reminder -w @illi-knows/api -- you@illinois.edu
 * The RSVP stays in their planner; cancel it on the event page afterwards if you like.
 */
import { loadConfig } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { Event, Rsvp, User } from '../models/index.js';
import { refreshEventStats } from '../services/rsvps.js';

const email = process.argv[2]?.toLowerCase();
if (!email) {
  console.error('Usage: npm run test-reminder -w @illi-knows/api -- you@illinois.edu');
  process.exit(1);
}

const config = loadConfig();
await connectDb(config.MONGODB_URI);
const user = await User.findOne({ email });
if (!user) {
  console.error(`No account for ${email}. Sign in once first, or run grant-role.`);
  await disconnectDb();
  process.exit(1);
}
const event = await Event.findOne({ status: 'published', startsAt: { $gt: new Date(Date.now() + 3 * 3_600_000) } }).sort({ startsAt: 1 });
if (!event) {
  console.error('No upcoming published event to attach the reminder to.');
  await disconnectDb();
  process.exit(1);
}
const rsvp = await Rsvp.findOneAndUpdate(
  { user: user._id, event: event._id },
  {
    $set: { going: true, reminder: '1h', remindAt: new Date(Date.now() - 60_000), reminderFailures: 0 },
    $unset: { reminderSentAt: 1, cancelledAt: 1 },
    $setOnInsert: { anonymous: false, inCalendar: false }
  },
  { upsert: true, returnDocument: 'after' }
);
await refreshEventStats(event._id);
console.log(`Due reminder set for ${email} on "${event.title}" (RSVP ${String(rsvp._id)}). It goes out on the next reminder run.`);
await disconnectDb();
