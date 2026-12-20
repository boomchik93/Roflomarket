import { useEffect, useState, type FormEvent, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, request } from './api';

export type Profile = { displayName: string; bio: string; email: string };
const empty: Profile = { displayName: '', bio: '', email: '' };

export function ProfileEdit({ userId, onSessionChanged, draft }: { userId: string; onSessionChanged: () => void; draft: RefObject<{ userId: string; profile: Profile } | null> }) {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile>(empty);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request('/me/profile', { signal: controller.signal, headers: { 'X-Expected-User-Id': userId } })
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result || typeof result !== 'object' || !('userId' in result) || result.userId !== userId || !('profile' in result)) throw new ApiError('INVALID_RESPONSE');
        const data = result.profile as Profile;
        if (!data || typeof data.displayName !== 'string' || typeof data.bio !== 'string' || typeof data.email !== 'string') throw new ApiError('INVALID_RESPONSE');
        setProfile(draft.current?.userId === userId ? draft.current.profile : data);
        setState('ready');
      }).catch(error => {
        if (controller.signal.aborted) return;
        setState('error');
        if (error instanceof ApiError && ['AUTH_REQUIRED', 'SESSION_CHANGED'].includes(error.code)) onSessionChanged();
      });
    return () => controller.abort();
  }, [userId, onSessionChanged, attempt, draft]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (state !== 'ready') return;
    setState('saving');
    setMessage('');
    try {
      await request('/me/profile', { method: 'PUT', headers: { 'X-Expected-User-Id': userId }, body: JSON.stringify(profile) });
      draft.current = null;
      navigate('/account');
    } catch (error) {
      if (error instanceof ApiError && ['AUTH_REQUIRED', 'SESSION_CHANGED'].includes(error.code)) onSessionChanged();
      setState('ready');
      setMessage('Не удалось сохранить профиль. Проверьте данные и соединение.');
    }
  }
  function update(change: Partial<Profile>) {
    const next = { ...profile, ...change };
    draft.current = { userId, profile: next };
    setProfile(next);
  }
  return <main className="page-shell profile-edit-page" id="main-content" tabIndex={-1}>
    <h1>Редактировать профиль</h1>
    <p>Данные аккаунта</p>
    {state === 'loading' && <p role="status">Загружаем профиль…</p>}
    {state === 'error' && <div role="alert"><p>Не удалось загрузить профиль.</p><button onClick={() => { setState('loading'); setAttempt(value => value + 1); }}>Попробовать снова</button></div>}
    {(state === 'ready' || state === 'saving') && <form className="profile-edit-form" onSubmit={save}>
      <label>Имя<input value={profile.displayName} maxLength={100} onChange={event => update({ displayName: event.target.value })} /></label>
      <label>О себе<textarea value={profile.bio} maxLength={500} onChange={event => update({ bio: event.target.value })} /></label>
      <label>Email<input type="email" value={profile.email} maxLength={254} onChange={event => update({ email: event.target.value })} /></label>
      {message && <p role="alert">{message}</p>}
      <div className="profile-edit-actions"><button className="primary-button" disabled={state === 'saving'}>{state === 'saving' ? 'Сохраняем…' : 'Сохранить'}</button><Link to="/account" onClick={() => { draft.current = null; }}>Отмена</Link></div>
    </form>}
  </main>;
}
