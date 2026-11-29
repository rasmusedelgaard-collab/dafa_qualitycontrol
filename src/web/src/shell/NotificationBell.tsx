import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { qk, useApi } from '../app/context';
import type { AppNotification } from '../api/types';
import { Icon, SkeletonRows, type IconName } from '../components';
import { useT } from '../i18n';
import { formatDateTime } from '../lib/dates';

const KIND_ICON: Record<string, IconName> = {
  InspectionSubmitted: 'clipboard',
  InspectionReturned: 'alert',
  InspectionApproved: 'check',
  InspectionFailed: 'flag',
  CapaAssigned: 'wrench',
  CapaDueSoon: 'calendar',
  CapaOverdue: 'alert',
};

/** Bell in the top bar with the unread count, and the in-app notification list. */
export function NotificationBell() {
  const api = useApi();
  const t = useT();
  const client = useQueryClient();
  const navigate = useNavigate();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const list = useQuery({ queryKey: qk.notifications, queryFn: () => api.getNotifications(), refetchInterval: 60_000, retry: false });
  const refresh = () => client.invalidateQueries({ queryKey: qk.notifications });
  const read = useMutation({ mutationFn: (id: string) => api.markNotificationRead(id), onSettled: refresh });
  const readAll = useMutation({ mutationFn: () => api.markAllNotificationsRead(), onSettled: refresh });
  const unread = list.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (n: AppNotification) => {
    if (!n.read) read.mutate(n.id);
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="bell" ref={boxRef}>
      <button
        type="button"
        className="bell__btn"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={unread ? `${t('common.notifications')}, ${unread} ${t('common.unread').toLowerCase()}` : t('common.notifications')}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="bell" size={20} stroke={1.9} />
        {unread ? (
          <span className="bell__badge" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="bell__panel" id={panelId} role="dialog" aria-label={t('common.notifications')}>
          <div className="bell__head">
            <h2 className="card-title">{t('common.notifications')}</h2>
            <div className="spacer" />
            <button type="button" className="link-btn" disabled={!unread} onClick={() => readAll.mutate()}>
              {t('common.markAllRead')}
            </button>
          </div>
          {list.isLoading ? (
            <SkeletonRows rows={4} label={t('common.loading')} />
          ) : (list.data?.items.length ?? 0) === 0 ? (
            <p className="secondary bell__empty">{t('common.noNotifications')}</p>
          ) : (
            <ul className="bell__list">
              {list.data?.items.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`bell__item${n.read ? '' : ' bell__item--unread'}`} onClick={() => pick(n)}>
                    <span className="tile" aria-hidden="true">
                      <Icon name={KIND_ICON[n.kind] ?? 'bell'} size={16} />
                    </span>
                    <span className="kv" style={{ minWidth: 0 }}>
                      <span className="bell__title">{n.title}</span>
                      <span className="bell__body">{n.text}</span>
                      <span className="caption">{formatDateTime(n.createdAt)}</span>
                    </span>
                    {n.read ? null : <span className="sr-only">{t('common.unread')}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
