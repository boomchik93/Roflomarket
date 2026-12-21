import { useEffect, useState } from 'react';
import { ApiError, request } from './api';

export function ProfileIdentity({ userId, login, onSessionChanged }: { userId: string; login: string; onSessionChanged: () => void }) {
  const [profile, setProfile] = useState<{ displayName: string; bio: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void request('/me/profile', { signal: controller.signal, headers: { 'X-Expected-User-Id': userId } })
      .then(result => {
        if (controller.signal.aborted || !result || typeof result !== 'object' || !('userId' in result) || result.userId !== userId || !('profile' in result)) return;
        const data = result.profile as { displayName?: unknown; bio?: unknown } | null;
        if (data && typeof data.displayName === 'string' && typeof data.bio === 'string') setProfile({ displayName: data.displayName, bio: data.bio });
      }).catch(error => {
        if (!controller.signal.aborted && error instanceof ApiError && ['AUTH_REQUIRED', 'SESSION_CHANGED'].includes(error.code)) onSessionChanged();
      });
    return () => controller.abort();
  }, [userId, onSessionChanged]);
  const name = profile?.displayName || login;
  return <>
    <div className="account-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</div>
    <div className="account-identity"><h1>{name}</h1><p>{profile?.bio || 'Участник Рофл-маркета'}</p></div>
  </>;
}
