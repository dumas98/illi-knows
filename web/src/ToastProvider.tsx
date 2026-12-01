import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ToastContext, type ToastAction } from './toast-context';

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; action?: ToastAction } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const hideIn = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  const show = useCallback(
    (message: string, action?: ToastAction) => {
      setToast({ message, action });
      hideIn(action ? 8000 : 3500);
    },
    [hideIn]
  );
  // Hovering or focusing a toast keeps it open, so there's time to reach Undo.
  const hold = () => window.clearTimeout(timer.current);
  const release = () => hideIn(3000);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* The live region stays in the page so screen readers announce each new message. */}
      <div id="toast" role="status" aria-live="polite" data-open={toast ? '' : undefined} onMouseEnter={hold} onMouseLeave={release} onFocus={hold} onBlur={release}>
        <span>{toast?.message}</span>
        {toast?.action && (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              setToast(null);
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </ToastContext.Provider>
  );
}
