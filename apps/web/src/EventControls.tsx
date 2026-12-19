import { useEffect, useRef, useState } from 'react';
import { ApiError, request } from './api';
import type { MarketEvent } from './Events';
import './event-controls.css';

type Action = 'close' | 'resolve' | 'cancel';
type Outcome = 'YES' | 'NO';
type Attempt = { action: Action; outcome?: Outcome; key: string };
type Draft = { selection: Outcome | ''; confirm: Action | null };
const actionLabel: Record<Action, string> = { close: 'Закрыть торги', resolve: 'Подтвердить исход', cancel: 'Отменить событие' };

function recover(storageKey: string): Attempt | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (!value || typeof value !== 'object' || !('action' in value) || !('key' in value) ||
        typeof value.key !== 'string' || !value.key || !['close', 'resolve', 'cancel'].includes(String(value.action))) return null;
    if (value.action === 'resolve' && (!('outcome' in value) || (value.outcome !== 'YES' && value.outcome !== 'NO'))) return null;
    return value as Attempt;
  } catch { return null; }
}

function recoverDraft(key: string): Draft {
  const empty: Draft = { selection: '', confirm: null };
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!value || typeof value !== 'object' || !('selection' in value) || !('confirm' in value) ||
        !['', 'YES', 'NO'].includes(String(value.selection)) ||
        ![null, 'close', 'resolve', 'cancel'].includes(value.confirm as Action | null) ||
        (value.confirm === 'resolve' && value.selection === '')) return empty;
    return value as Draft;
  } catch { return empty; }
}

export function EventControls({ event, userId, onChanged, onExecuted, onSessionChanged }: { event: MarketEvent; userId: string; onChanged: () => void; onExecuted?: () => void; onSessionChanged?: () => void }) {
  const storageKey = `roflomarket:event-action:${userId}:${event.id}`;
  const draftKey = `roflomarket:event-action-draft:${userId}:${event.id}:${event.status}`;
  const [pending, setPending] = useState<Attempt | null>(() => recover(storageKey));
  const [draft, setDraft] = useState<Draft>(() => recoverDraft(draftKey));
  const { selection, confirm } = draft;
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [, updateClock] = useState(0);
  const running = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    const remaining = Date.parse(event.resultDeadline ?? '') - Date.now();
    if (!Number.isFinite(remaining) || remaining < 0) return;
    const timer = window.setTimeout(() => updateClock(n => n + 1), Math.min(remaining + 1, 2147483647));
    return () => window.clearTimeout(timer);
  }, [event.resultDeadline]);

  function editDraft(change: Partial<Draft>) {
    const next = { ...draft, ...change };
    setDraft(next);
    try { sessionStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* The current screen still works. */ }
  }

  async function send(attempt: Attempt) {
    if (running.current) return;
    running.current = true; setBusy(true); setMessage('');
    try {
      const result = await request(`/events/${encodeURIComponent(event.id)}/${attempt.action}`, {
        method: 'POST', headers: { 'Idempotency-Key': attempt.key, 'X-Expected-User-Id': userId },
        body: JSON.stringify(attempt.action === 'resolve' ? { outcome: attempt.outcome } : {}),
      });
      const expectedStatus = attempt.action === 'close' ? 'AWAITING_OUTCOME' : attempt.action === 'resolve' ? 'RESOLVED' : 'CANCELLED';
      if (!result || typeof result !== 'object' || !('id' in result) || result.id !== event.id ||
          !('creatorId' in result) || result.creatorId !== userId || !('status' in result) || result.status !== expectedStatus ||
          (attempt.action === 'resolve' && (!('outcome' in result) || result.outcome !== attempt.outcome)))
        throw new ApiError('INVALID_RESPONSE', undefined, true);
      if (!active.current) return;
      sessionStorage.removeItem(storageKey); setPending(null); setDraft({ selection: '', confirm: null }); setFinished(true);
      try { sessionStorage.removeItem(draftKey); } catch { /* The action already succeeded. */ }
      setMessage(attempt.action === 'resolve' ? 'Исход подтверждён.' : attempt.action === 'cancel' ? 'Событие отменено.' : 'Торги закрыты.');
      onChanged();
      if (attempt.action !== 'close') onExecuted?.();
    } catch (reason) {
      if (!active.current) return;
      const failure = reason instanceof ApiError ? reason : new ApiError('UNKNOWN', undefined, true);
      if (failure.uncertain || ['AUTH_REQUIRED', 'SESSION_CHANGED', 'KEY_REUSED'].includes(failure.code)) {
        setMessage(failure.code === 'SESSION_CHANGED' || failure.code === 'AUTH_REQUIRED'
          ? 'Сессия изменилась. Войдите в прежний аккаунт и повторите проверку.'
          : 'Результат действия неизвестен. Повторите проверку с теми же данными.');
        if (failure.code === 'SESSION_CHANGED' || failure.code === 'AUTH_REQUIRED') onSessionChanged?.();
      } else {
        sessionStorage.removeItem(storageKey); setPending(null); editDraft({ confirm: null });
        setMessage(failure.code === 'INVALID_STATE' ? 'Статус события изменился. Данные обновлены.' :
          failure.code === 'NOT_CREATOR' ? 'Только автор может управлять событием.' : 'Не удалось выполнить действие. Проверьте состояние события и попробуйте снова.');
        onChanged();
      }
    } finally { running.current = false; if (active.current) setBusy(false); }
  }

  function submit(action: Action) {
    if (running.current || pending || (action === 'resolve' && !selection)) return;
    const attempt: Attempt = { action, key: crypto.randomUUID(), ...(action === 'resolve' ? { outcome: selection as Outcome } : {}) };
    try { sessionStorage.setItem(storageKey, JSON.stringify(attempt)); }
    catch { setMessage('Не удалось сохранить данные операции. Разрешите хранение данных в браузере.'); return; }
    setPending(attempt);
    void send(attempt);
  }

  const open = event.status === 'OPEN';
  const waiting = event.status === 'AWAITING_OUTCOME';
  const withinDeadline = waiting && !!event.resultDeadline && Number.isFinite(Date.parse(event.resultDeadline)) && Date.now() <= Date.parse(event.resultDeadline);
  if (!open && !waiting && !pending && !message) return null;
  return <section className="event-controls" aria-labelledby="manage-heading">
    <h2 id="manage-heading">Управление событием</h2>
    {pending ? <>
      <p>Результат предыдущего действия «{actionLabel[pending.action]}»{pending.outcome && ` (${pending.outcome === 'YES' ? 'Да' : 'Нет'})`} неизвестен. Проверьте его повторно.</p>
      <button type="button" disabled={busy} onClick={() => void send(pending)}>{busy ? 'Проверяем…' : 'Проверить действие'}</button>
    </> : <>
      {waiting && event.resultDeadline && <p>Подтвердить исход можно до <time dateTime={event.resultDeadline}>{new Date(event.resultDeadline).toLocaleString(undefined, { timeZoneName: 'short' })}</time>.</p>}
      {waiting && !withinDeadline && <p>Срок подтверждения прошёл или недоступен. Сервер проверит состояние события.</p>}
      {!confirm && !finished && <div className="event-action-buttons">
        {open && <button type="button" onClick={() => editDraft({ confirm: 'close' })}>Закрыть торги</button>}
        {withinDeadline && <fieldset><legend>Выберите исход</legend>
          <label><input type="radio" name="event-result" checked={selection === 'YES'} onChange={() => editDraft({ selection: 'YES' })} /> Да</label>
          <label><input type="radio" name="event-result" checked={selection === 'NO'} onChange={() => editDraft({ selection: 'NO' })} /> Нет</label>
          <button type="button" disabled={!selection} onClick={() => editDraft({ confirm: 'resolve' })}>Выбрать исход</button>
        </fieldset>}
        {(open || waiting) && <button type="button" onClick={() => editDraft({ confirm: 'cancel' })}>Отменить событие</button>}
      </div>}
      {confirm && <div className="event-confirm" role="group" aria-label="Подтверждение действия">
        <p>{confirm === 'resolve' ? `Подтвердить исход «${selection === 'YES' ? 'Да' : 'Нет'}»? После подтверждения выполнятся выплаты.` :
          confirm === 'cancel' ? 'Отменить событие? Участникам вернут средства по правилам отмены.' : 'Закрыть торги досрочно? Открыть их снова нельзя.'}</p>
        <p><strong>{event.question}</strong></p>
        {confirm === 'resolve' && !withinDeadline && <p>Срок подтверждения прошёл или недоступен. Обновите состояние события.</p>}
        <button type="button" disabled={busy || (confirm === 'resolve' && !withinDeadline)} onClick={() => submit(confirm)}>{actionLabel[confirm]}</button>{' '}
        <button type="button" disabled={busy} onClick={() => editDraft({ confirm: null })}>Вернуться</button>
      </div>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
