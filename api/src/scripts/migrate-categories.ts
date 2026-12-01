/**
 * Moves events from the old five categories (Music, Food, Sports, Career, Arts) to the current ten,
 * and turns "Food" into the free-food tag.
 *
 * - Events whose title matches a sample event get that sample's new category and tag.
 * - Any other "Food" event becomes Social, tagged free food when it's free to attend.
 * - Everything else keeps its category (Music, Sports, Career and Arts still exist).
 *
 * Prints what it would change. Add --apply to write. Safe to run more than once.
 * Run with: npm run migrate:categories -w @illi-knows/api [-- --apply]
 */
import type { Category } from '@illi-knows/shared';
import { loadConfig } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { Event } from '../models/index.js';

/** Sample events that moved category or gained the tag. */
const BY_TITLE: Record<string, { category: Category; freeFood?: boolean }> = {
  'Farmers market': { category: 'Social' },
  'Dumpling-making night': { category: 'Culture', freeFood: true },
  'Late-night pancake study break': { category: 'Social', freeFood: true },
  'Food truck Friday': { category: 'Social' },
  'Hack night': { category: 'Workshops', freeFood: true },
  'Printmaking open studio': { category: 'Workshops' },
  'Open design critique': { category: 'Talks' },
  'Blitz chess tournament': { category: 'Social' },
  'Free pizza and club fair': { category: 'Social', freeFood: true },
  'Guest lecture: Designing for trust': { category: 'Talks' },
  'Songwriting workshop': { category: 'Workshops' }
};

const apply = process.argv.includes('--apply');
const config = loadConfig();
await connectDb(config.MONGODB_URI);

// Read the raw documents: old "Food" values don't pass the current schema.
const docs = await Event.collection
  .find({ $or: [{ category: 'Food' }, { title: { $in: Object.keys(BY_TITLE) } }, { freeFood: { $exists: false } }] }, { projection: { title: 1, category: 1, freeFood: 1, 'price.isFree': 1 } })
  .toArray();

const moves = new Map<string, number>();
let changed = 0;
for (const d of docs) {
  const title = String(d.title);
  const known = BY_TITLE[title];
  const oldCategory = String(d.category);
  const category = known?.category ?? (oldCategory === 'Food' ? 'Social' : oldCategory);
  const freeFood = known ? (known.freeFood ?? false) : oldCategory === 'Food' ? d.price?.isFree !== false : (d.freeFood ?? false);
  if (category === oldCategory && freeFood === d.freeFood) continue;
  changed++;
  const key = category === oldCategory ? `${category} (unchanged${freeFood ? ', free food' : ''})` : `${oldCategory} → ${category}${freeFood ? ' + free food' : ''}`;
  moves.set(key, (moves.get(key) ?? 0) + 1);
  if (apply) await Event.collection.updateOne({ _id: d._id }, { $set: { category, freeFood } });
}

const leftover = await Event.collection.countDocuments({ category: 'Food' });
console.log(`${apply ? 'Changed' : 'Would change'} ${changed} of ${await Event.estimatedDocumentCount()} events:`);
for (const [k, n] of [...moves].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
if (!apply) console.log('Nothing written. Run again with --apply to write these changes.');
else console.log(`Events still in "Food": ${leftover}`);

await disconnectDb();
