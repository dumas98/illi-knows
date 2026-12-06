import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CATEGORIES, CATEGORY_HINTS, CATEGORY_LABELS, type Category, type PlaceKind, type EventInput, type EventLocationType, type OrganizerEventDTO, type PlaceDTO, type TipInput } from '@illi-knows/shared';
import { useAuth } from '../auth/context';
import { ApiError } from '../lib/api';
import { campusMinutes, dayKey } from '../lib/format';
import { useAddTip, useEventArtwork, useImageSource, useOrganizerEvent, usePlaces, useSaveEvent } from '../queries';
import { useToast } from '../toast-context';
import { usePageTitle } from '../lib/usePageTitle';
import { SignInToOrganize, StatusPill } from './Organize';
import { BannerEditor, BANNER_FILE_LIMIT } from '../components/BannerEditor';
import { Combobox, Select } from '../components/Menu';
import { SimpleEditor } from '../components/simple-editor/SimpleEditor';

interface FormState {
  title: string;
  description: string;
  descriptionHtml?: string;
  category: Category;
  date: string;
  startTime: string;
  endTime: string;
  placeName: string;
  locationType: EventLocationType;
  locationDetail: string;
  locationText: string;
  zoomUrl: string;
  organizationId: string;
  hostName: string;
  checkIn: boolean;
  isFree: boolean;
  freeFood: boolean;
  price: string;
  priceNote: string;
}

const PLACE_KIND_LABELS: Record<PlaceKind, string> = {
  building: 'Building',
  residence: 'Housing',
  library: 'Library',
  venue: 'Venue',
  recreation: 'Recreation',
  quad: 'Quad',
  green: 'Green',
  field: 'Field'
};

const KIND_ORDER: PlaceKind[] = ['venue', 'library', 'recreation', 'quad', 'green', 'field', 'building', 'residence'];

type Errors = Partial<Record<keyof EventInput | 'hostName' | 'banner' | 'thumbnail' | 'form', string>>;

const hhmm = (iso: string) => {
  const m = campusMinutes(iso);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

function initialState(e: OrganizerEventDTO | undefined, defaultOrg: string, today: string): FormState {
  if (!e) {
    return {
      title: '',
      description: '',
      category: 'Music',
      date: today,
      startTime: '19:00',
      endTime: '21:00',
      placeName: '',
      locationType: 'on_campus',
      locationDetail: '',
      locationText: '',
      zoomUrl: '',
      organizationId: defaultOrg,
      hostName: '',
      checkIn: false,
      isFree: true,
      freeFood: false,
      price: '',
      priceNote: ''
    };
  }
  return {
    title: e.title,
    description: e.description,
    descriptionHtml: e.descriptionHtml,
    category: e.category,
    date: dayKey(e.startsAt),
    startTime: hhmm(e.startsAt),
    endTime: hhmm(e.endsAt),
    placeName: e.place?.name ?? '',
    locationType: e.locationType ?? (!e.place && e.locationText ? 'off_campus' : 'on_campus'),
    locationDetail: e.place ? (e.locationDetail ?? '') : '',
    locationText: e.place || e.locationType === 'online' ? '' : e.locationText,
    zoomUrl: e.zoomUrl ?? '',
    organizationId: e.host.organizationId ?? '',
    hostName: e.host.name,
    checkIn: e.checkInEnabled,
    isFree: e.price.isFree,
    freeFood: e.freeFood,
    price: e.price.amountCents ? String(e.price.amountCents / 100) : '',
    priceNote: e.price.note ?? ''
  };
}

function findPlace(places: PlaceDTO[], name: string): PlaceDTO | undefined {
  const n = name.trim().toLowerCase();
  return places.find(p => p.name.toLowerCase() === n);
}

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && (
        <span className="small muted" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span className="err" id={`${id}-err`} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

const BANNER_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function EventImageField({ kind, event, disabled, change, setChange, formError }: {
  kind: 'banner' | 'thumbnail';
  event?: OrganizerEventDTO;
  disabled: boolean;
  change?: File | null;
  setChange: (change: File | null | undefined) => void;
  formError?: string;
}) {
  const id = useId();
  const isThumbnail = kind === 'thumbnail';
  const version = isThumbnail ? event?.thumbnailVersion : event?.bannerVersion;
  const stored = useEventArtwork(event?.id, version, kind);
  const [editor, setEditor] = useState<{ source: Blob; newSelection: boolean }>();
  const [error, setError] = useState('');
  const preview = change === undefined ? stored.data : change ?? undefined;
  const imageRef = useImageSource(preview);
  const message = error || formError;
  const hasSavedImage = !!version;
  const updateImage = (next: File | null | undefined) => {
    setError('');
    setChange(next);
  };

  return (
    <div className="field">
      <label htmlFor={id}>{isThumbnail ? 'Event thumbnail' : 'Banner image'}</label>
      <p id={`${id}-hint`} className="small muted">
        JPEG, PNG, or WebP up to 2 MB. {isThumbnail
          ? 'Optional square image for event lists. Events without one show category artwork.'
          : 'Wide image for the event detail page.'}
      </p>
      {preview ? (
        <img className={isThumbnail ? "thumbnail-preview" : "event-banner banner-preview"} ref={imageRef} alt={change ? `Selected ${kind} preview` : `Current event ${kind}`} />
      ) : change === null ? (
        <p className="small muted" role="status">The {kind} will be removed when you save.</p>
      ) : hasSavedImage && stored.isPending ? (
        <p className="small muted" role="status">Loading current {kind}…</p>
      ) : hasSavedImage && stored.isError ? (
        <p className="small muted">Couldn&apos;t load the current {kind}.</p>
      ) : null}
      <input
        id={id}
        type="file"
        className="banner-picker"
        accept={BANNER_FILE_TYPES.join(',')}
        disabled={disabled}
        aria-invalid={!!message}
        aria-describedby={message ? `${id}-hint ${id}-error` : `${id}-hint`}
        onChange={e => {
          const selected = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!selected) return;
          if (!BANNER_FILE_TYPES.includes(selected.type) || selected.size === 0) {
            setError('Choose a JPEG, PNG, or WebP image.');
          } else if (selected.size > BANNER_FILE_LIMIT) {
            setError(`Choose a ${kind} under 2 MB.`);
          } else {
            setError('');
            setEditor({ source: selected, newSelection: true });
          }
        }}
      />
      {message && <p id={`${id}-error`} className="err" role="alert">{message}</p>}
      <div className="row">
        {preview && (
          <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => setEditor({ source: preview, newSelection: false })}>
            Edit {kind}
          </button>
        )}
        {(preview || (hasSavedImage && change === undefined)) && (
          <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => updateImage(hasSavedImage ? null : undefined)}>
            Remove image
          </button>
        )}
        {hasSavedImage && change !== undefined && (
          <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => updateImage(undefined)}>
            Undo Change
          </button>
        )}
      </div>
      {editor && (
        <BannerEditor
          {...editor}
          kind={kind}
          onApply={file => {
            updateImage(file);
            setEditor(undefined);
          }}
          onCancel={() => setEditor(undefined)}
        />
      )}
    </div>
  );
}

/** `tip` is the admin's word-of-mouth form: a typed host name, and it goes straight to the review queue. */
function FormBody({ event, today, mode = 'event' }: { event?: OrganizerEventDTO; today: string; mode?: 'event' | 'tip' }) {
  const { me } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const places = usePlaces();
  const save = useSaveEvent(event?.id);
  const addTip = useAddTip();
  const tip = mode === 'tip';
  const pending = save.isPending || addTip.isPending;
  const placeOptions = useMemo(
    () =>
      [...(places.data ?? [])]
        // Before anything is typed, the list starts with likely event spots and ends with housing.
        .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name))
        .map(p => ({ value: p.key, label: p.name, hint: PLACE_KIND_LABELS[p.kind] })),
    [places.data]
  );
  const ids = useId();
  const id = (name: string) => `${ids}-${name}`;
  const [f, setF] = useState<FormState>(() => initialState(event, me?.organizations[0]?.id ?? '', today));
  const [errors, setErrors] = useState<Errors>({});
  const [bannerChange, setBannerChange] = useState<File | null>();
  const [thumbnailChange, setThumbnailChange] = useState<File | null>();
  const [inlineFiles, setInlineFiles] = useState<Record<string, File>>({});
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF(prev => ({ ...prev, [k]: v }));

  const live = event?.status === 'published';
  const waiting = event?.status === 'in_review';
  const canDraft = !tip && (!event || event.status === 'draft' || event.status === 'changes_requested');
  const describedBy = (name: string, hint = false) => (errors[name as keyof Errors] ? `${id(name)}-err` : hint ? `${id(name)}-hint` : undefined);

  const submit = (sendForReview: boolean) => (ev?: FormEvent) => {
    ev?.preventDefault();
    if (pending) return;
    const local: Errors = {};
    if (!f.title.trim()) local.title = 'Enter an event name.';
    if (tip && !f.hostName.trim()) local.hostName = 'Enter who is hosting it.';
    if (!f.date) local.date = 'Pick a date.';
    const onCampus = f.locationType === 'on_campus';
    const offCampus = f.locationType === 'off_campus';
    const online = f.locationType === 'online';
    const placeKey = onCampus
      ? findPlace(places.data ?? [], f.placeName)?.key ?? (event?.place?.name === f.placeName ? event.place.key : null)
      : null;
    // An existing listing with no location can still be edited without supplying one.
    const legacyMissing = event && !event.locationType && !event.place && !event.locationText
      && onCampus && !f.placeName.trim() && !f.locationDetail.trim();
    if (onCampus && !placeKey && (f.placeName.trim() || (sendForReview && !legacyMissing))) {
      local.placeKey = 'Pick a place from the list.';
    }
    if (sendForReview && offCampus && !f.locationText.trim()) local.locationText = 'Enter the street address.';
    if (sendForReview && online && !f.zoomUrl.trim()) local.zoomUrl = 'Enter the Zoom link.';
    if (!f.isFree && !(Number(f.price) > 0)) local.priceDollars = 'Enter a price, or mark the event as free.';
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    const input: EventInput = {
      title: f.title,
      description: f.description,
      ...(f.descriptionHtml !== undefined ? { descriptionHtml: f.descriptionHtml } : {}),
      category: f.category,
      date: f.date,
      startTime: f.startTime,
      endTime: f.endTime,
      placeKey,
      locationDetail: placeKey ? f.locationDetail : '',
      locationText: offCampus ? f.locationText : '',
      ...(legacyMissing ? {} : { locationType: f.locationType }),
      ...(online ? { zoomUrl: f.zoomUrl } : {}),
      organizationId: f.organizationId || null,
      isFree: f.isFree,
      priceDollars: f.isFree ? null : Number(f.price),
      priceNote: f.isFree ? '' : f.priceNote,
      freeFood: f.freeFood,
      submit: sendForReview,
      checkIn: f.checkIn
    };
    // Keep removed files available for undo, but send only images still in the editor.
    const descriptionImages = Object.entries(inlineFiles).filter(([id]) => input.descriptionHtml?.includes(`data-image-id="${id}"`));
    const banner = bannerChange ?? undefined;
    const thumbnail = thumbnailChange ?? undefined;
    setErrors({});
    const onError = (err: Error) => {
      if (err instanceof ApiError && banner && ['invalid_banner', 'payload_too_large'].includes(err.code)) {
        setErrors({ banner: err.message });
      } else if (err instanceof ApiError && Object.keys(err.fields).length) {
        setErrors(Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k, v[0]])) as Errors);
      } else setErrors({ form: err.message || 'Something went wrong. Try again.' });
    };
    if (tip) {
      const { organizationId: _org, submit: _submit, checkIn: _checkIn, ...rest } = input;
      const tipInput: TipInput = { ...rest, hostName: f.hostName };
      addTip.mutate({ input: tipInput, banner, thumbnail, descriptionImages }, {
        onSuccess: saved => {
          toast(`${saved.title} added to the review queue`);
          navigate('/review');
        },
        onError
      });
      return;
    }
    save.mutate({ input, banner, thumbnail, descriptionImages, removeBanner: bannerChange === null, removeThumbnail: thumbnailChange === null }, {
      onSuccess: saved => {
        toast(saved.status === 'in_review' ? `${saved.title} sent for review` : `${saved.title} saved as a draft`);
        navigate('/organize');
      },
      onError
    });
  };

  return (
    <form className="panel eform" noValidate onSubmit={submit(true)}>
      {event && (
        <p className="row" style={{ gap: 8 }}>
          <span className="small muted">Status</span> <StatusPill event={event} />
        </p>
      )}
      {event?.reviewNote && (
        <div className="notice notice-bad" role="note">
          <strong>Reviewer note:</strong> {event.reviewNote}
        </div>
      )}
      {(live || waiting) && (
        <div className="notice" role="note">
          {live
            ? 'This event is live. Saving sends it back to review, and it stays hidden until a reviewer approves it again. RSVPs and reminders are kept.'
            : 'This event is waiting for review. Saving keeps it in the queue with your changes.'}
        </div>
      )}

      <EventImageField
        kind="banner"
        event={event}
        disabled={pending}
        change={bannerChange}
        formError={errors.banner}
        setChange={change => {
          setBannerChange(change);
          setErrors(previous => previous.banner ? { ...previous, banner: undefined } : previous);
        }}
      />

      <EventImageField
        kind="thumbnail"
        event={event}
        disabled={pending}
        change={thumbnailChange}
        formError={errors.thumbnail}
        setChange={change => {
          setThumbnailChange(change);
          setErrors(previous => previous.thumbnail ? { ...previous, thumbnail: undefined } : previous);
        }}
      />

      <Field id={id('title')} label="Event name" error={errors.title}>
        <input
          id={id('title')}
          type="text"
          value={f.title}
          maxLength={120}
          placeholder="Vinyl swap meet"
          aria-invalid={!!errors.title}
          aria-describedby={describedBy('title')}
          onChange={e => set('title', e.target.value)}
        />
      </Field>

      <div className="two">
        {tip ? (
          <Field id={id('host')} label="Hosted by" error={errors.hostName}>
            <input
              id={id('host')}
              type="text"
              value={f.hostName}
              maxLength={100}
              placeholder="Lantern Society"
              aria-invalid={!!errors.hostName}
              aria-describedby={describedBy('hostName')}
              onChange={e => set('hostName', e.target.value)}
            />
          </Field>
        ) : (
          <Field id={id('host')} label="Hosted by" error={errors.organizationId}>
            <Select
              id={id('host')}
              value={f.organizationId}
              options={[
                ...(me?.organizations ?? []).map(o => ({ value: o.id, label: o.name })),
                { value: '', label: me?.name ?? 'Me', hint: 'Just me' }
              ]}
              onChange={v => set('organizationId', v)}
            />
          </Field>
        )}
        <Field id={id('category')} label="Category" error={errors.category} hint={CATEGORY_HINTS[f.category]}>
          <Select id={id('category')} value={f.category} options={CATEGORIES.map(c => ({ value: c, label: CATEGORY_LABELS[c] }))} onChange={v => set('category', v as Category)} />
        </Field>
      </div>

      <div className="three">
        <Field id={id('date')} label="Date" error={errors.date}>
          <input
            id={id('date')}
            type="date"
            value={f.date}
            min={today}
            aria-invalid={!!errors.date}
            aria-describedby={describedBy('date')}
            onChange={e => set('date', e.target.value)}
          />
        </Field>
        <Field id={id('start')} label="Starts" error={errors.startTime}>
          <input id={id('start')} type="time" value={f.startTime} step={300} onChange={e => set('startTime', e.target.value)} />
        </Field>
        <Field id={id('end')} label="Ends" error={errors.endTime} hint={f.endTime && f.endTime < f.startTime ? 'Ends the next day' : undefined}>
          <input
            id={id('end')}
            type="time"
            value={f.endTime}
            step={300}
            aria-invalid={!!errors.endTime}
            aria-describedby={describedBy('endTime', true)}
            onChange={e => set('endTime', e.target.value)}
          />
        </Field>
      </div>

      <Field id={id('locationType')} label="Location type">
        <select
          id={id('locationType')}
          value={f.locationType}
          onChange={e => {
            set('locationType', e.target.value as EventLocationType);
            setErrors(previous => ({ ...previous, placeKey: undefined, locationDetail: undefined, locationText: undefined, zoomUrl: undefined }));
          }}
        >
          <option value="on_campus">On campus</option>
          <option value="off_campus">Off campus</option>
          <option value="online">Online</option>
        </select>
      </Field>
      {f.locationType === 'off_campus' ? (
        <Field id={id('locationText')} label="Street address" error={errors.locationText}>
          <input
            id={id('locationText')}
            type="text"
            value={f.locationText}
            maxLength={200}
            placeholder="123 E Green St, Champaign, IL"
            aria-invalid={!!errors.locationText}
            aria-describedby={describedBy('locationText')}
            onChange={e => set('locationText', e.target.value)}
          />
        </Field>
      ) : f.locationType === 'online' ? (
        <Field id={id('zoomUrl')} label="Zoom link" error={errors.zoomUrl}>
          <input
            id={id('zoomUrl')}
            type="url"
            value={f.zoomUrl}
            maxLength={2048}
            placeholder="https://illinois.zoom.us/j/…"
            aria-invalid={!!errors.zoomUrl}
            aria-describedby={describedBy('zoomUrl')}
            onChange={e => set('zoomUrl', e.target.value)}
          />
        </Field>
      ) : (
        <div className="two">
          <Field id={id('placeKey')} label="Campus place" error={errors.placeKey} hint="Start typing a building, hall, or quad.">
            <Combobox
              id={id('placeKey')}
              value={f.placeName}
              options={placeOptions}
              placeholder="Illini Union"
              invalid={!!errors.placeKey}
              describedBy={describedBy('placeKey', true)}
              onChange={v => set('placeName', v)}
              empty="No campus place matches."
            />
          </Field>
          <Field id={id('detail')} label="Room or spot (optional)" error={errors.locationDetail}>
            <input id={id('detail')} type="text" value={f.locationDetail} maxLength={120} placeholder="Room 210" onChange={e => set('locationDetail', e.target.value)} />
          </Field>
        </div>
      )}

      <SimpleEditor
        id={id('desc')}
        eventId={event?.id}
        files={inlineFiles}
        plainText={f.description}
        html={f.descriptionHtml}
        error={errors.descriptionHtml ?? errors.description}
        onChange={html => set('descriptionHtml', html)}
        onImage={(id, file) => setInlineFiles(current => ({ ...current, [id]: file }))}
      />

      <label className="check">
        <input type="checkbox" checked={f.isFree} onChange={e => set('isFree', e.target.checked)} /> Free to attend
      </label>
      <label className="check check-hint">
        <input type="checkbox" checked={f.freeFood} onChange={e => set('freeFood', e.target.checked)} />
        <span>
          Free food
          <span className="small muted">Food is served at no cost. Students can filter for this on Discover.</span>
        </span>
      </label>
      {!f.isFree && (
        <div className="two">
          <Field id={id('price')} label="Price in dollars" error={errors.priceDollars}>
            <input
              id={id('price')}
              type="number"
              min={0}
              step={0.5}
              inputMode="decimal"
              value={f.price}
              aria-invalid={!!errors.priceDollars}
              aria-describedby={describedBy('priceDollars')}
              onChange={e => set('price', e.target.value)}
            />
          </Field>
          <Field id={id('pnote')} label="Price note (optional)" error={errors.priceNote}>
            <input id={id('pnote')} type="text" value={f.priceNote} maxLength={80} placeholder="Pay at the door" onChange={e => set('priceNote', e.target.value)} />
          </Field>
        </div>
      )}

      {!tip && (
        <label className="check check-hint">
          <input type="checkbox" checked={f.checkIn} onChange={e => set('checkIn', e.target.checked)} />
          <span>
            Check people in at the door
            <span className="small muted">Optional. Shows a QR code and a short code during the event, so Insights can count who showed up.</span>
          </span>
        </label>
      )}

      <p className="small muted">
        {tip
          ? 'The tip goes into the pending queue like any other listing. Approve it there to publish it.'
          : 'New and edited events go to the review queue before anyone else can see them.'}
      </p>
      {errors.form && (
        <p className="err" role="alert">
          {errors.form}
        </p>
      )}
      <div className="row formactions">
        <Link className="btn" to={tip ? '/review' : '/organize'}>
          Cancel
        </Link>
        {canDraft && (
          <button className="btn" type="button" disabled={pending} onClick={submit(false)}>
            Save draft
          </button>
        )}
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? 'Saving…' : tip ? 'Add to review queue' : 'Send for review'}
        </button>
      </div>
    </form>
  );
}

export function EventForm() {
  const { id } = useParams();
  usePageTitle(id ? 'Edit event' : 'Create event');
  const { status } = useAuth();
  const existing = useOrganizerEvent(id);
  const [today] = useState(() => dayKey(new Date()));

  if (status === 'loading') return <div className="skeleton">Loading…</div>;
  if (status !== 'signed-in') return <SignInToOrganize title={id ? 'Edit event' : 'Create event'} />;

  let body: ReactNode;
  if (!id) body = <FormBody today={today} />;
  else if (existing.isPending) body = <div className="skeleton">Loading…</div>;
  else if (existing.isError || !existing.data) {
    body = (
      <div className="panel empty stack" role="alert">
        <h2>We couldn&apos;t find that event</h2>
        <p className="muted">It may have been deleted, or it belongs to an organization you aren&apos;t part of.</p>
        <Link className="btn btn-primary" to="/organize">
          Back to your events
        </Link>
      </div>
    );
  } else if (!existing.data.editable) {
    body = (
      <div className="panel empty stack">
        <h2>This event can&apos;t be edited</h2>
        <p className="muted">{existing.data.ended ? 'It has already ended.' : `It was ${existing.data.status}.`}</p>
        <Link className="btn btn-primary" to="/organize">
          Back to your events
        </Link>
      </div>
    );
  } else body = <FormBody key={existing.data.id} event={existing.data} today={today} />;

  return (
    <section className="narrow">
      <Link to="/organize">Back to your events</Link>
      <h1>{id ? 'Edit event' : 'Create event'}</h1>
      {body}
    </section>
  );
}

export function TipForm() {
  usePageTitle('Add a word-of-mouth tip');
  const { status, me } = useAuth();
  const [today] = useState(() => dayKey(new Date()));
  if (status === 'loading') return <div className="skeleton">Loading…</div>;
  if (status !== 'signed-in') return <SignInToOrganize title="Add a word-of-mouth tip" text="Sign in with an admin account to add tips to the review queue." />;
  return (
    <section className="narrow">
      <Link to="/review">Back to the review queue</Link>
      <h1>Add a word-of-mouth tip</h1>
      <p className="muted">For events you heard about from a flyer, a group chat, or a friend.</p>
      {me?.roles.includes('admin') ? (
        <FormBody today={today} mode="tip" />
      ) : (
        <div className="panel empty stack">
          <h2>Admins only</h2>
          <p className="muted">Ask an admin to add it, or post it yourself as an organizer.</p>
        </div>
      )}
    </section>
  );
}
