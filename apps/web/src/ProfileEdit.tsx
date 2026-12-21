import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, request } from './api';
import { ThemeRoflik } from './MarketFeedback';
import './profile-edit.css';

export type Profile = { displayName: string; bio: string; email: string };
const empty: Profile = { displayName: '', bio: '', email: '' };
const profileFields = [
  ['displayName', 'Имя'],
  ['bio', 'О себе'],
  ['email', 'Email'],
] as const;

export function ProfileEdit({ userId, login, onSessionChanged, draft }: { userId: string; login?: string; onSessionChanged: () => void; draft: RefObject<{ userId: string; profile: Profile } | null> }) {
  const [profile, setProfile] = useState<Profile>(empty);
  const [savedProfile, setSavedProfile] = useState<Profile>(empty);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [nameError, setNameError] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [savedSuccessfully, setSavedSuccessfully] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request('/me/profile', { signal: controller.signal, headers: { 'X-Expected-User-Id': userId } })
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result || typeof result !== 'object' || !('userId' in result) || result.userId !== userId || !('profile' in result)) throw new ApiError('INVALID_RESPONSE');
        const data = result.profile as Profile;
        if (!data || typeof data.displayName !== 'string' || typeof data.bio !== 'string' || typeof data.email !== 'string') throw new ApiError('INVALID_RESPONSE');
        setSavedProfile(data);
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
    if (!profile.displayName.trim()) {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    setState('saving');
    setMessage('');
    setSavedSuccessfully(false);
    try {
      await request('/me/profile', { method: 'PUT', headers: { 'X-Expected-User-Id': userId }, body: JSON.stringify(profile) });
      const saved = {
        displayName: profile.displayName.trim(),
        bio: profile.bio.trim(),
        email: profile.email.trim(),
      };
      if (draft.current?.userId === userId) draft.current = null;
      setProfile(saved);
      setSavedProfile(saved);
      setState('ready');
      setSavedSuccessfully(true);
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
    if (change.displayName?.trim()) setNameError(false);
    setSavedSuccessfully(false);
  }
  const previewName = profile.displayName.trim() || login || 'Участник Рофл-маркета';
  const bio = profile.bio.trim();
  const changedFields = profileFields.filter(([field]) => profile[field].trim() !== savedProfile[field].trim());
  return <main className="page-shell profile-edit-page" id="main-content" tabIndex={-1}>
    <header className="profile-edit-heading">
      <Link to="/account" className="profile-edit-back">
        <span aria-hidden="true">←</span> К аккаунту
      </Link>
      <h1>Редактировать профиль</h1>
    </header>
    {state === 'loading' && <p className="profile-edit-state" role="status">Загружаем профиль…</p>}
    {state === 'error' && <div className="profile-edit-state">
      <p role="alert">Не удалось загрузить профиль.</p>
      <button className="primary-button" type="button" onClick={() => { setState('loading'); setAttempt(value => value + 1); }}>Попробовать снова</button>
    </div>}
    {(state === 'ready' || state === 'saving') && <div className="profile-edit-layout">
      <form className="profile-edit-form" onSubmit={save} aria-labelledby="profile-edit-fields">
        <h2 id="profile-edit-fields">Данные аккаунта</h2>
        <fieldset disabled={state === 'saving'}>
          <label htmlFor="profile-display-name">Имя</label>
          <input
            id="profile-display-name"
            ref={nameInput}
            autoComplete="nickname"
            value={profile.displayName}
            maxLength={100}
            required
            pattern=".*\S.*"
            aria-invalid={nameError || undefined}
            aria-describedby={nameError ? 'profile-name-error' : undefined}
            onChange={event => update({ displayName: event.target.value })}
            onInvalid={event => {
              event.preventDefault();
              setNameError(true);
              event.currentTarget.focus();
            }}
          />
          {nameError && <p id="profile-name-error" className="profile-edit-field-error" role="alert">Укажите имя профиля.</p>}
          <label htmlFor="profile-bio">О себе</label>
          <textarea id="profile-bio" rows={4} value={profile.bio} maxLength={500} onChange={event => update({ bio: event.target.value })} aria-describedby="profile-bio-limit" />
          <span id="profile-bio-limit" className="profile-edit-hint">{profile.bio.length} / 500 символов</span>
          <label htmlFor="profile-email">Email</label>
          <input id="profile-email" type="email" autoComplete="email" value={profile.email} maxLength={254} onChange={event => update({ email: event.target.value })} aria-describedby="profile-email-hint" />
          <span id="profile-email-hint" className="profile-edit-hint">Email не отображается в карточке профиля.</span>
        </fieldset>
        {message && <p className="profile-edit-error" role="alert">{message}</p>}
        <div className="profile-edit-actions">
          <button type="submit" className="primary-button" disabled={state === 'saving'}>{state === 'saving' ? 'Сохраняем…' : 'Сохранить'}</button>
          <Link to="/account" onClick={() => { draft.current = null; }}>Отмена</Link>
        </div>
        <div aria-live="polite">
          {savedSuccessfully && <p className="profile-edit-success">
            <span className="profile-edit-success-icon" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="m3.7 8.3 2.8 2.8 5.8-6" />
              </svg>
            </span>
            Изменения сохранены.
          </p>}
        </div>
      </form>
      <div className="profile-edit-sidebar">
        <aside className="profile-edit-preview" aria-labelledby="profile-edit-preview-title">
          <h2 id="profile-edit-preview-title">Предпросмотр профиля</h2>
          <div className="profile-edit-preview-card">
            <div className="account-avatar" aria-hidden="true">{Array.from(previewName)[0]?.toUpperCase()}</div>
            <div className="profile-edit-preview-identity">
              <p className="profile-edit-preview-name">{previewName}</p>
              <p className="profile-edit-preview-bio">{bio || 'Участник Рофл-маркета'}</p>
            </div>
          </div>
        </aside>
        <div className="profile-edit-coach">
          <div className="profile-edit-coach-note">
            <ThemeRoflik className="profile-edit-roflik" />
            <div>
              <h2>Совет Рофлика</h2>
              <p aria-live="polite">{bio
                ? 'Так будет выглядеть твоё описание после сохранения.'
                : 'Напиши пару слов о том, за какими событиями следишь.'}</p>
            </div>
          </div>
          <div role="status" aria-atomic="true">
            {changedFields.length > 0 && <div className="profile-edit-draft">
              <p>Есть несохранённые изменения</p>
              <ul aria-label="Изменённые поля">
                {changedFields.map(([field, label]) => <li key={field}>{label}</li>)}
              </ul>
            </div>}
          </div>
        </div>
      </div>
    </div>}
  </main>;
}
