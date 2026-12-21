import { useEffect, useRef, useState } from 'react';
import { ApiError, request } from './api';
import type { MarketEvent } from './Events';
import './event-controls.css';

type Action = 'close' | 'resolve' | 'cancel';
type Outcome = 'YES' | 'NO';
type Attempt = { action: Action; outcome?: Outcome; key: string; rejected?: boolean; paused?: boolean; requestId?: string };
type Draft = { selection: Outcome | ''; confirm: Action | null };
const actionLabel: Record<Action, string> = { close: 'Закрыть торги', resolve: 'Подтвердить исход', cancel: 'Отменить событие' };
const attemptUpdated = 'roflomarket:event-action-updated';
const deadlineFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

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
    const sync = (event: Event) => {
      if ((event as CustomEvent<string>).detail === storageKey) setPending(recover(storageKey));
    };
    window.addEventListener(attemptUpdated, sync);
    setPending(recover(storageKey));
    return () => window.removeEventListener(attemptUpdated, sync);
  }, [storageKey]);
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

  async function send(attempt: Attempt, firstRequest = false) {
    if (running.current) return;
    const inFlight = { ...attempt, rejected: false, paused: false, requestId: crypto.randomUUID() };
    try { sessionStorage.setItem(storageKey, JSON.stringify(inFlight)); }
    catch { setMessage('Не удалось сохранить данные операции. Разрешите хранение данных в браузере.'); return; }
    setPending(inFlight);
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
      sessionStorage.removeItem(storageKey); setPending(null); setDraft({ selection: '', confirm: null });
      setFinished(!(attempt.action === 'close' && event.status === 'AWAITING_OUTCOME'));
      try { sessionStorage.removeItem(draftKey); } catch { /* The action already succeeded. */ }
      setMessage(attempt.action === 'resolve' ? 'Исход подтверждён.' : attempt.action === 'cancel' ? 'Событие отменено.' : 'Торги закрыты.');
      onChanged();
      if (attempt.action !== 'close') onExecuted?.();
    } catch (reason) {
      const failure = reason instanceof ApiError ? reason : new ApiError('UNKNOWN', undefined, true);
      const sessionError = failure.code === 'SESSION_CHANGED' || failure.code === 'AUTH_REQUIRED';
      if (sessionError && (firstRequest || attempt.rejected === true)) {
        // A remounted view may already have sent a newer request or removed this one.
        const current = recover(storageKey);
        if (current?.key === attempt.key && current.requestId === inFlight.requestId) {
          try {
            sessionStorage.setItem(storageKey, JSON.stringify({ ...current, rejected: true, paused: false }));
            window.dispatchEvent(new CustomEvent(attemptUpdated, { detail: storageKey }));
          } catch { /* Leave the request uncertain if the rejection cannot be saved. */ }
        }
      }
      if (!active.current) return;
      if (failure.uncertain || ['AUTH_REQUIRED', 'SESSION_CHANGED', 'KEY_REUSED'].includes(failure.code)) {
        const rejected = sessionError && (firstRequest || attempt.rejected === true);
        const updated = { ...inFlight, rejected, paused: false };
        try { sessionStorage.setItem(storageKey, JSON.stringify(updated)); } catch { /* Keep the saved attempt. */ }
        setPending(updated);
        setMessage(sessionError
          ? 'Сессия изменилась. Войдите в прежний аккаунт.'
          : 'Результат действия неизвестен. Повторите проверку с теми же данными.');
        if (sessionError) onSessionChanged?.();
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
    void send(attempt, true);
  }

  function declineRepeat() {
    if (!pending || busy) return;
    if (pending.rejected) {
      try { sessionStorage.removeItem(storageKey); sessionStorage.removeItem(draftKey); }
      catch { setMessage('Не удалось удалить сохранённое действие. Проверьте настройки браузера.'); return; }
      setPending(null); setDraft({ selection: '', confirm: null });
      setMessage('Отклонённое действие отменено.');
      onChanged();
    } else {
      const paused = { ...pending, paused: true };
      try { sessionStorage.setItem(storageKey, JSON.stringify(paused)); }
      catch { setMessage('Не удалось сохранить состояние. Проверьте настройки браузера.'); return; }
      setPending(paused); setMessage(''); onChanged();
    }
  }

  function resumeReview() {
    if (!pending) return;
    const updated = { ...pending, paused: false };
    try { sessionStorage.setItem(storageKey, JSON.stringify(updated)); }
    catch { setMessage('Не удалось сохранить состояние. Проверьте настройки браузера.'); return; }
    setPending(updated);
  }

  const open = event.status === 'OPEN';
  const waiting = event.status === 'AWAITING_OUTCOME';
  const withinDeadline = waiting && !!event.resultDeadline && Number.isFinite(Date.parse(event.resultDeadline)) && Date.now() <= Date.parse(event.resultDeadline);
  if (!open && !waiting && !pending && !message) return null;
  return <section className="event-controls" aria-labelledby="manage-heading">
    <h2 id="manage-heading">Управление событием</h2>
    {pending ? <>
      <p>{pending.rejected ? 'Предыдущее действие отклонено из-за смены сессии.' : 'Результат предыдущего действия неизвестен.'} «{actionLabel[pending.action]}»{pending.outcome && ` (${pending.outcome === 'YES' ? 'Да' : 'Нет'})`}.</p>
      {pending.paused ? <>
        <p>Действие не повторяется. Его результат может быть неизвестен; другие действия заблокированы до проверки.</p>
        <button type="button" disabled={busy} onClick={resumeReview}>Вернуться к проверке</button>
      </> : <>
        {!pending.rejected && <p>Повтор отправит тот же запрос: если действие ещё не выполнено, оно может выполниться.</p>}
        <button type="button" disabled={busy} onClick={() => void send(pending)}>{busy ? 'Отправляем…' : pending.rejected ? 'Повторить действие' : 'Повторить запрос'}</button>{' '}
        <button type="button" disabled={busy} onClick={declineRepeat}>{pending.rejected ? 'Отказаться от действия' : 'Не повторять'}</button>
      </>}
    </> : <>
      {withinDeadline && event.resultDeadline && <div className="control-deadline">
        <span className="control-deadline-icon" aria-hidden="true">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5l3 1.7"/>
          </svg>
        </span>
        <div>
          <span>Подтвердить исход до</span>
          <time dateTime={event.resultDeadline}>{deadlineFormat.format(new Date(event.resultDeadline))}</time>
        </div>
      </div>}
      {waiting && !withinDeadline && <p>Срок подтверждения прошёл или недоступен. Сервер проверит состояние события.</p>}
      {!confirm && !finished && <div className="event-action-buttons">
        {open && <button type="button" onClick={() => editDraft({ confirm: 'close' })}>Закрыть торги</button>}
        {withinDeadline && <>
          <fieldset className="result-options"><legend>Какой исход подтвердился?</legend>
            <label data-outcome="YES"><input type="radio" name="event-result" checked={selection === 'YES'} onChange={() => editDraft({ selection: 'YES' })} /> Да</label>
            <label data-outcome="NO"><input type="radio" name="event-result" checked={selection === 'NO'} onChange={() => editDraft({ selection: 'NO' })} /> Нет</label>
          </fieldset>
          <button className="result-continue" type="button" disabled={!selection} onClick={() => editDraft({ confirm: 'resolve' })}>Перейти к подтверждению</button>
        </>}
        {(open || waiting) && <div className="cancel-action">
          <button type="button" onClick={() => editDraft({ confirm: 'cancel' })}>Отменить событие</button>
        </div>}
      </div>}
      {confirm && <div className="event-confirm" data-action={confirm} role="group" aria-labelledby="event-confirm-heading">
        <div className="confirmation-summary">
          <h3 id="event-confirm-heading">{confirm === 'resolve' ? `Подтвердить исход «${selection === 'YES' ? 'Да' : 'Нет'}»?` :
            confirm === 'cancel' ? 'Отменить событие?' : 'Закрыть торги досрочно?'}</h3>
          <p className="confirmation-event">{event.question}</p>
          <p>{confirm === 'resolve' ? 'После подтверждения выполнятся выплаты.' :
            confirm === 'cancel' ? 'Участникам вернут средства по правилам отмены.' : 'Открыть торги снова нельзя.'}</p>
          {confirm === 'resolve' && !withinDeadline && <p>Срок подтверждения прошёл или недоступен. Обновите состояние события.</p>}
        </div>
        <div className="confirmation-buttons">
          <button type="button" disabled={busy || (confirm === 'resolve' && !withinDeadline)} onClick={() => submit(confirm)}>{actionLabel[confirm]}</button>
          <button className="confirm-back" type="button" disabled={busy} onClick={() => editDraft({ confirm: null })}>Вернуться</button>
        </div>
      </div>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
