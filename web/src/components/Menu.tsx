import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/*
 * Dropdowns in the site's own style, replacing the browser's built-in menus (which can't be styled).
 * Both follow the WAI-ARIA combobox pattern: focus stays on the trigger, arrow keys move through the
 * options, Enter picks, Escape closes, and screen readers hear the highlighted option.
 */

export interface MenuOption {
  value: string;
  label: string;
  /** Smaller grey text after the label. */
  hint?: string;
}

const GAP = 6;
const MAX_HEIGHT = 300;

/** Places the open list under its trigger (or above, near the bottom of the screen), outside any clipping parent. */
function placeList(anchor: HTMLElement, list: HTMLElement): void {
  const r = anchor.getBoundingClientRect();
  const below = window.innerHeight - r.bottom - GAP - 8;
  const above = r.top - GAP - 8;
  const up = below < 180 && above > below;
  const width = Math.max(r.width, 220);
  Object.assign(list.style, {
    position: 'fixed',
    left: `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`,
    width: `${width}px`,
    maxHeight: `${Math.max(120, Math.min(MAX_HEIGHT, up ? above : below))}px`,
    top: up ? '' : `${r.bottom + GAP}px`,
    bottom: up ? `${window.innerHeight - r.top + GAP}px` : ''
  });
}

function OptionList({
  id,
  options,
  active,
  selected,
  anchor,
  onPick,
  onHover,
  empty,
  render
}: {
  id: string;
  options: MenuOption[];
  active: number;
  selected?: string;
  anchor: RefObject<HTMLElement | null>;
  onPick: (o: MenuOption) => void;
  onHover: (i: number) => void;
  empty?: ReactNode;
  render?: (o: MenuOption) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const place = () => anchor.current && list.current && placeList(anchor.current, list.current);
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  return createPortal(
    // Keeps focus on the trigger while clicking or scrolling the list.
    <ul id={id} ref={list} role="listbox" className="menu" style={{ position: 'fixed' }} onMouseDown={e => e.preventDefault()}>
      {options.length === 0 && empty ? (
        <li className="menu-empty" role="presentation">
          {empty}
        </li>
      ) : (
        options.map((o, i) => (
          <li
            key={o.value}
            id={`${id}-${i}`}
            data-index={i}
            role="option"
            aria-selected={o.value === selected}
            className={`menu-opt${i === active ? ' is-active' : ''}`}
            onMouseMove={() => i !== active && onHover(i)}
            onClick={() => onPick(o)}
          >
            <span className="menu-label">{render ? render(o) : o.label}</span>
            {o.hint && <span className="menu-hint">{o.hint}</span>}
            {o.value === selected && (
              <svg className="menu-check" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </li>
        ))
      )}
    </ul>,
    document.body
  );
}

/**
 * Closes an open menu when someone presses outside it. Blur alone isn't enough: Safari doesn't focus
 * buttons when they're clicked, so a click elsewhere never blurs them.
 */
function useCloseOnOutsidePress(open: boolean, trigger: RefObject<HTMLElement | null>, listId: string, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => {
      const target = e.target as Node;
      if (trigger.current?.contains(target) || document.getElementById(listId)?.contains(target)) return;
      close();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, [open, trigger, listId, close]);
}

/** A styled replacement for <select>. */
export function Select({
  id,
  value,
  options,
  onChange,
  disabled,
  invalid,
  describedBy,
  variant,
  className
}: {
  id: string;
  value: string;
  options: MenuOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** "compact" for the header. */
  variant?: 'compact';
  className?: string;
}) {
  const listId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const typed = useRef({ text: '', at: 0 });
  const close = useCallback(() => setOpen(false), []);
  useCloseOnOutsidePress(open, button, listId, close);
  const current = options.find(o => o.value === value);
  const selectedIndex = Math.max(0, options.findIndex(o => o.value === value));

  const show = (at = selectedIndex) => {
    setActive(at);
    setOpen(true);
  };
  const pick = (o: MenuOption | undefined) => {
    setOpen(false);
    if (o && o.value !== value) onChange(o.value);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => (open ? setActive(a => Math.min(last, a + 1)) : show()),
      ArrowUp: () => (open ? setActive(a => Math.max(0, a - 1)) : show()),
      Home: () => open && setActive(0),
      End: () => open && setActive(last),
      PageDown: () => open && setActive(a => Math.min(last, a + 8)),
      PageUp: () => open && setActive(a => Math.max(0, a - 8)),
      Enter: () => (open ? pick(options[active]) : show()),
      ' ': () => (open ? pick(options[active]) : show()),
      Escape: () => setOpen(false)
    };
    const handler = keys[e.key];
    if (handler && !(e.key === 'Escape' && !open)) {
      e.preventDefault();
      handler();
      return;
    }
    if (e.key === 'Tab' && open) {
      pick(options[active]);
      return;
    }
    // Type-ahead: jump to the first option starting with what was typed.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 600 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const hit = options.findIndex(o => o.label.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) {
        if (open) setActive(hit);
        else show(hit);
      }
    }
  };

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        className={`selectbtn${variant === 'compact' ? ' selectbtn-compact' : ''}${className ? ` ${className}` : ''}`}
        onClick={() => {
          button.current?.focus();
          if (open) setOpen(false);
          else show();
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      >
        <span className="selectbtn-text">{current?.label ?? 'Choose…'}</span>
        <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true">
          <path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <OptionList id={listId} options={options} active={active} selected={value} anchor={button} onPick={pick} onHover={setActive} />}
    </>
  );
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** Shows the matched part of a name in bold. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = norm(query.trim());
  const at = q ? norm(text).indexOf(q) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <b>{text.slice(at, at + q.length)}</b>
      {text.slice(at + q.length)}
    </>
  );
}

/** A text box that suggests matching options as you type (used for campus places). */
export function Combobox({
  id,
  value,
  options,
  onChange,
  placeholder,
  invalid,
  describedBy,
  empty,
  limit = 60
}: {
  id: string;
  value: string;
  options: MenuOption[];
  onChange: (text: string) => void;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  /** Shown when nothing matches. */
  empty?: ReactNode;
  limit?: number;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const matches = useMemo(() => {
    const q = norm(value.trim());
    if (!q) return options.slice(0, limit);
    const starts: MenuOption[] = [];
    const contains: MenuOption[] = [];
    for (const o of options) {
      const n = norm(o.label);
      if (n.startsWith(q)) starts.push(o);
      else if (n.includes(q) || n.split(/\s+/).some(w => w.startsWith(q))) contains.push(o);
    }
    return [...starts, ...contains].slice(0, limit);
  }, [options, value, limit]);

  const pick = (o: MenuOption) => {
    onChange(o.label);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive(a => Math.min(matches.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && open && active >= 0 && matches[active]) {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const close = useCallback(() => setOpen(false), []);
  useCloseOnOutsidePress(open, input, listId, close);

  const exact = matches.length === 1 && norm(matches[0]!.label) === norm(value.trim());

  return (
    <>
      <input
        ref={input}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && !exact}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={e => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {open && !exact && (
        <OptionList
          id={listId}
          options={matches}
          active={active}
          anchor={input}
          onPick={pick}
          onHover={setActive}
          empty={empty}
          render={o => <Highlight text={o.label} query={value} />}
        />
      )}
    </>
  );
}
