/**
 * Makes the course-staff accounts: ta.admin@illi-knows.test (admin, organizer and student) and
 * ta.student@illi-knows.test (a regular student), plus two regular students for the class demo.
 * Their Firebase logins are imported separately (see docs/grader-accounts.md); the API only lets
 * a grader-domain login in when this script has made its account.
 */
import { GRADER_EMAIL_DOMAIN, type Role } from '@illi-knows/shared';
import { loadConfig } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { User } from '../models/index.js';

const GRADERS: { email: string; name: string; roles: Role[] }[] = [
  { email: `ta.admin@${GRADER_EMAIL_DOMAIN}`, name: 'TA Admin', roles: ['student', 'organizer', 'admin'] },
  { email: `ta.student@${GRADER_EMAIL_DOMAIN}`, name: 'TA Student', roles: ['student'] },
  { email: `demo.student1@${GRADER_EMAIL_DOMAIN}`, name: 'Demo Student 1', roles: ['student'] },
  { email: `demo.student2@${GRADER_EMAIL_DOMAIN}`, name: 'Demo Student 2', roles: ['student'] }
];
// The first version of this script used these logins; rename them rather than leave strays.
const RENAMED: Record<string, string> = {
  [`grader1@${GRADER_EMAIL_DOMAIN}`]: `ta.admin@${GRADER_EMAIL_DOMAIN}`,
  [`grader2@${GRADER_EMAIL_DOMAIN}`]: `ta.student@${GRADER_EMAIL_DOMAIN}`
};

const config = loadConfig();
await connectDb(config.MONGODB_URI);
for (const [from, to] of Object.entries(RENAMED)) {
  if (!(await User.exists({ email: to }))) await User.updateOne({ email: from }, { $set: { email: to } });
}
for (const { email, name, roles } of GRADERS) {
  const user = await User.findOneAndUpdate(
    { email },
    {
      $set: { name, roles, 'preferences.emailReminders': false },
      $setOnInsert: { email }
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  console.log(`${user.email}: ${user.roles.join(', ')}`);
}
await disconnectDb();
