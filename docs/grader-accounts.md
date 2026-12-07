# Logins for course staff

TAs sign in at https://illi-knows.web.app with an email and password instead of an Illinois account.

| Login | Roles |
| --- | --- |
| `ta.admin@illi-knows.test` | admin, organizer, student: review queue, posting events, RSVPs |
| `ta.student@illi-knows.test` | student: browsing, RSVPs, planner |
| `demo.student1@illi-knows.test` | student, for the class demo |
| `demo.student2@illi-knows.test` | student, for the class demo |

The passwords are not in the repository. They live in `grader-logins.local.txt` (git-ignored) on the machine that made them.

## How it works

- `illi-knows.test` is a reserved domain, so it never receives email and no reminders are sent.
- The API accepts a login on that domain only when the account already exists in the database (`npm run create-graders -w @illi-knows/api`), and only when Firebase has it as verified. Nobody can sign up with one.
- The Firebase logins were added with `firebase auth:import` (standard scrypt hashes, `emailVerified: true`).
- To change a password, delete the login in the Firebase console (Authentication → Users) and import it again with a new hash. A reset email won't work, because the address gets no mail.
