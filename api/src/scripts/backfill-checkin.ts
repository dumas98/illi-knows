/**
 * Check-in became opt-in per event. Events that already have check-ins (from before that, or from
 * the seed) get check-in turned on, so their attendance keeps showing in Insights and planners.
 * Safe to run more than once. Run with: npm run backfill:checkin -w @illi-knows/api
 */
import { loadConfig } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { Event, Rsvp } from '../models/index.js';
import { checkInKeys } from '../services/checkin.js';

const config = loadConfig();
await connectDb(config.MONGODB_URI);

const withCheckIns = await Rsvp.distinct('event', { checkedInAt: { $exists: true } });
const events = await Event.find({ _id: { $in: withCheckIns }, 'checkIn.enabled': { $ne: true } }).select('_id').lean();
for (const e of events) await Event.updateOne({ _id: e._id }, { $set: { 'checkIn.enabled': true, ...checkInKeys() } });
console.log(`Turned on check-in for ${events.length} events that already had check-ins (${withCheckIns.length} in total have check-ins).`);

await disconnectDb();
