import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { errorMessage } from '../lib/errors';
import { Icon } from './Icon';

export interface ToastAction {
  label: string;
  onClick?: () => void;
  href?: string;
}

interface ToastItem {
  id: number;
  kind: 'info' | 'error';
  text: string;
  action?: ToastAction;
  dismissLabel?: string;
}

export interface ToastApi {
  show: (text: string) => void;
  /** `action` adds a button (e.g. Retry) or a link to the message. */
  error: (error: unknown, fallback?: string, action?: ToastAction) => void;
}

type Push = (kind: ToastItem['kind'], text: string, action?: ToastAction, dismissLabel?: string) => void;

const ToastContext = createContext<Push | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const push = useCallback(
    (kind: ToastItem['kind'], text: string, action?: ToastAction, dismissLabel?: string) => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-3), { id, kind, text, action, dismissLabel }]);
      window.setTimeout(() => dismiss(id), action ? 15000 : kind === 'error' ? 8000 : 4500);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.kind === 'error' ? ' toast--error' : ''}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            <span className="toast__text">{t.text}</span>
            {t.action?.href ? (
              <a className="toast__action" href={t.action.href}>
                {t.action.label}
              </a>
            ) : t.action ? (
              <button type="button" className="toast__action" onClick={() => { dismiss(t.id); t.action?.onClick?.(); }}>
                {t.action.label}
              </button>
            ) : null}
            <button type="button" className="toast__close" aria-label={t.dismissLabel ?? 'Dismiss'} onClick={() => dismiss(t.id)}>
              <Icon name="x" size={14} stroke={2.4} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast(): ToastApi {
  const push = useContext(ToastContext);
  // The provider sits above the language; messages are worded here, in the caller's language.
  const t = useT();
  const api = useMemo<ToastApi>(
    () => ({
      show: (text) => push?.('info', text, undefined, t('common.dismiss')),
      error: (error, fallback, action) => push?.('error', errorMessage(error, fallback, t), action, t('common.dismiss')),
    }),
    [push, t],
  );
  if (!push) throw new Error('useToast must be used inside ToastProvider');
  return api;
}
