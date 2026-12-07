export const CAMPUS_TIMEZONE = 'America/Chicago';
export const CAMPUS_EMAIL_DOMAIN = 'illinois.edu';
/**
 * Course staff sign in with username-style logins on this reserved domain (.test never receives mail).
 * The accounts are made by the create-grader-accounts script; nobody can sign up with one.
 */
export const GRADER_EMAIL_DOMAIN = 'illi-knows.test';
export const DESCRIPTION_IMAGE_LIMIT = 3;

export const ROLES = ['student', 'organizer', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Event categories. Short values go in URLs and the database; labels are what people see. */
export const CATEGORIES = ['Music', 'Arts', 'Sports', 'Career', 'Talks', 'Workshops', 'Social', 'Culture', 'Faith', 'Service'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, string> = {
  Music: 'Music',
  Arts: 'Arts & Performance',
  Sports: 'Sports & Fitness',
  Career: 'Career',
  Talks: 'Talks & Academic',
  Workshops: 'Workshops',
  Social: 'Social',
  Culture: 'Culture',
  Faith: 'Faith',
  Service: 'Service'
};
/** What each category covers. Shown in the event form and given to the extractor. */
export const CATEGORY_HINTS: Record<Category, string> = {
  Music: 'Concerts, open mics, jam sessions',
  Arts: 'Theater, dance, film, exhibits',
  Sports: 'Games, intramurals, climbing, yoga',
  Career: 'Fairs, info sessions, resume reviews',
  Talks: 'Lectures, seminars, research talks',
  Workshops: 'Hands-on sessions and trainings',
  Social: 'Mixers, game nights, socials',
  Culture: 'Cultural celebrations and heritage events',
  Faith: 'Worship, study groups, spiritual events',
  Service: 'Volunteering and community service'
};
export const categoryLabel = (c: string): string => CATEGORY_LABELS[c as Category] ?? c;

export const REMINDER_MINUTES = { none: 0, '1h': 60, '1d': 1440, '1w': 10080 } as const;
export type Reminder = keyof typeof REMINDER_MINUTES;
export const REMINDERS = Object.keys(REMINDER_MINUTES) as Reminder[];
export const REMINDER_LABELS: Record<Reminder, string> = {
  none: 'No reminder',
  '1h': '1 hour before',
  '1d': '1 day before',
  '1w': '1 week before'
};

export const EVENT_STATUSES = ['draft', 'in_review', 'changes_requested', 'published', 'rejected', 'cancelled'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  changes_requested: 'Needs changes',
  published: 'Published',
  rejected: 'Rejected',
  cancelled: 'Cancelled'
};

export const REVIEW_DECISIONS = ['submitted', 'approved', 'changes_requested', 'rejected'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const SOURCE_KINDS = ['organizer', 'event_board', 'instagram', 'word_of_mouth'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const FEED_KINDS = ['event_board', 'instagram', 'word_of_mouth'] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
export const SOURCE_LABELS: Record<SourceKind, string> = {
  organizer: 'Organizer',
  event_board: 'Event board',
  instagram: 'Instagram',
  word_of_mouth: 'Word of mouth'
};

export const FLAG_CODES = ['location_missing', 'possible_duplicate', 'not_an_event', 'date_from_image', 'other'] as const;
export type FlagCode = (typeof FLAG_CODES)[number];
/** Flags that keep a listing out of "Approve all from a source": a person has to look at these. A missing location doesn't. */
export const HOLD_FLAGS: readonly FlagCode[] = ['possible_duplicate', 'not_an_event', 'date_from_image', 'other'];
/** Review queue filter by what a listing needs checked: everything, nothing flagged, or one kind of flag. */
export const REVIEW_CHECKS = ['all', 'clean', 'location_missing', 'possible_duplicate', 'date_from_image', 'not_an_event', 'other'] as const;
export type ReviewCheck = (typeof REVIEW_CHECKS)[number];
export const REVIEW_CHECK_LABELS: Record<ReviewCheck, string> = {
  all: 'All',
  clean: 'No issues',
  location_missing: 'Location missing',
  possible_duplicate: 'Possible duplicate',
  date_from_image: 'Date to check',
  not_an_event: 'Maybe not an event',
  other: 'Other'
};

export const FOUND_VIA = ['instagram', 'event_board', 'friends', 'search', 'map', 'other'] as const;
export type FoundVia = (typeof FOUND_VIA)[number];
export const FOUND_VIA_LABELS: Record<FoundVia, string> = {
  instagram: 'Instagram',
  event_board: 'Event board',
  friends: 'Friends',
  search: 'Search',
  map: 'Map',
  other: 'Other'
};

export const PLACE_KINDS = ['building', 'residence', 'library', 'venue', 'recreation', 'quad', 'green', 'field'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const ORG_KINDS = ['club', 'department', 'office', 'other'] as const;
export type OrgKind = (typeof ORG_KINDS)[number];

/** The three seeded accounts behind the demo "View as" menu. Only used when the API runs with DEMO_MODE. */
export const DEMO_PERSONAS = [
  { key: 'student', name: 'Denise Ruiz', email: 'denise.ruiz@example.edu', label: 'Denise, student', home: '/' },
  { key: 'organizer', name: 'Tim Okafor', email: 'tim.okafor@example.edu', label: 'Tim, organizer', home: '/organize' },
  { key: 'admin', name: 'Alex Moreno', email: 'alex.moreno@example.edu', label: 'Alex, admin', home: '/review' }
] as const;
export type DemoPersonaKey = (typeof DEMO_PERSONAS)[number]['key'];
export const DEMO_HEADER = 'x-demo-persona';

/** Door check-in, which organizers turn on per event. */
export const CHECKIN_OPENS_BEFORE_MINUTES = 30;
export const CHECKIN_CLOSES_AFTER_MINUTES = 30;
/** The QR code on the organizer's screen changes this often. */
export const CHECKIN_QR_SECONDS = 60;
