import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { qk, useApi, useMe, useSessionActions } from '../app/context';
import { markSignedOut, readAccessCode } from '../app/signin';
import { Avatar, Button, ErrorState, Modal, SkeletonRows, useToast } from '../components';
import { useT } from '../i18n';
import { ThemeSwitch } from './ThemeSwitch';

/**
 * Dev-mode user switcher (from `dev/users`): pick a demo user to test roles and sites.
 * In Entra mode it only shows who is signed in, a link to My settings and the sign-out button.
 */
export function UserSwitcher({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const session = useSessionActions();
  const navigate = useNavigate();
  const toast = useToast();
  const isDev = me.authMode === 'Dev';

  const users = useQuery({ queryKey: qk.devUsers, queryFn: () => api.getDevUsers(readAccessCode()), enabled: isDev });

  const login = useMutation({
    mutationFn: (userId: string) => api.devLogin(userId, readAccessCode()),
    onSuccess: (user) => {
      onClose();
      navigate('/');
      session.signedIn(user);
      toast.show(user.name);
    },
    onError: (e) => toast.error(e),
  });
  const logout = useMutation({
    mutationFn: () => api.logout(),
    onMutate: () => markSignedOut(),
    onSuccess: async () => {
      onClose();
      navigate('/');
      await session.signedOut();
    },
    onError: (e) => {
      markSignedOut(false);
      toast.error(e);
    },
  });

  return (
    <Modal
      title={isDev ? t('signin.switchUser') : me.name}
      subtitle={isDev ? t('signin.switchUserHelp') : me.email}
      onClose={onClose}
      footer={
        <div className="row-flex">
          <Link to="/profile" className="btn btn--secondary btn--md" onClick={onClose}>
            {t('nav.profile')}
          </Link>
          <Button variant="secondary" size="md" icon="logout" loading={logout.isPending} onClick={() => logout.mutate()}>
            {t('common.signOut')}
          </Button>
        </div>
      }
    >
      <ThemeSwitch />
      {isDev ? (
        users.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : users.isError ? (
          <ErrorState text="The demo users could not be loaded." onRetry={() => void users.refetch()} />
        ) : (
          <div className="user-list">
            {(users.data ?? []).map((u) => (
              <button
                key={u.id}
                type="button"
                className="user-opt"
                aria-current={u.id === me.id ? 'true' : undefined}
                disabled={login.isPending}
                data-autofocus={u.id === me.id ? '' : undefined}
                onClick={() => (u.id === me.id ? onClose() : login.mutate(u.id))}
              >
                <Avatar initials={u.initials} solid={u.id === me.id} />
                <span className="kv">
                  <span className="user-opt__name">{u.name}</span>
                  <span className="kv__k">
                    {u.title} · {u.access}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )
      ) : null}
    </Modal>
  );
}
