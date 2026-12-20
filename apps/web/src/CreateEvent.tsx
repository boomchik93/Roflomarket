import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, createEvent, type NewEvent } from './api';
import './create-event.css';
import { DateTimePicker, parseLocalDate } from './DateTimePicker';

type Attempt = { key: string; event: NewEvent };
type Draft = { question: string; criteria: string; closesAt: string };
type Errors = { question?: string; resolutionCriteria?: string; closesAt?: string };
const storageKey = (userId: string) => `roflomarket:create-event:${userId}`;
const draftKey = (userId: string) => `roflomarket:create-event-draft:${userId}`;

function readDraft(userId: string): Draft {
  const empty = { question: '', criteria: '', closesAt: '' };
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(draftKey(userId)) ?? 'null');
    if (typeof value !== 'object' || value === null || !('question' in value) ||
        !('criteria' in value) || !('closesAt' in value) || typeof value.question !== 'string' ||
        typeof value.criteria !== 'string' || typeof value.closesAt !== 'string') return empty;
    return { question: value.question, criteria: value.criteria, closesAt: value.closesAt };
  } catch { return empty; }
}

function readAttempt(userId: string): Attempt | null {
  try {
    const text = sessionStorage.getItem(storageKey(userId));
    if (!text) return null;
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || !('key' in value) || typeof value.key !== 'string' ||
        !('event' in value) || typeof value.event !== 'object' || value.event === null) throw new Error();
    const event = value.event as Record<string, unknown>;
    if (typeof event.question !== 'string' || typeof event.resolutionCriteria !== 'string' || typeof event.closesAt !== 'string') throw new Error();
    return { key: value.key, event: { question: event.question, resolutionCriteria: event.resolutionCriteria, closesAt: event.closesAt } };
  } catch { return null; }
}

export function CreateEvent({ userId, onSessionChanged }: { userId: string; onSessionChanged: () => void }) {
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState<Attempt | null>(() => readAttempt(userId));
  const [draft, setDraft] = useState(() => readDraft(userId));
  const { question, criteria, closesAt } = draft;
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function editDraft(change: Partial<Draft>) {
    const next = { ...draft, ...change };
    setDraft(next);
    try { sessionStorage.setItem(draftKey(userId), JSON.stringify(next)); }
    catch { /* Form input remains usable when storage is unavailable. */ }
  }

  async function send(current: Attempt) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const id = await createEvent(current.event, current.key, userId);
      if (!active.current) return;
      sessionStorage.removeItem(storageKey(userId));
      try { sessionStorage.removeItem(draftKey(userId)); } catch { /* The event was already created. */ }
      setAttempt(null);
      navigate('/events/' + encodeURIComponent(id), { replace: true });
    } catch (error) {
      if (!active.current) return;
      if (error instanceof ApiError && error.uncertain) {
        setMessage('Не удалось узнать, создано ли событие. Повторите проверку: повтор не создаст второе событие.');
      } else if (error instanceof ApiError && (error.code === 'AUTH_REQUIRED' || error.code === 'SESSION_CHANGED')) {
        setMessage('Сессия изменилась. Войдите в прежний аккаунт и повторите проверку.');
        onSessionChanged();
      } else {
        sessionStorage.removeItem(storageKey(userId));
        setAttempt(null);
        if (error instanceof ApiError && error.code === 'INVALID_INPUT' && error.field === 'closesAt')
          setErrors({ closesAt: 'Укажите дату и время в будущем.' });
        else setMessage('Не удалось создать событие. Проверьте данные и попробуйте ещё раз.');
      }
    } finally { sending.current = false; if (active.current) setBusy(false); }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current || attempt) return;
    const q = question.trim(), c = criteria.trim();
    const date = parseLocalDate(closesAt);
    const invalid: Errors = {};
    if ([...q].length < 1 || [...q].length > 500) invalid.question = 'Введите от 1 до 500 символов.';
    if ([...c].length < 1 || [...c].length > 500) invalid.resolutionCriteria = 'Введите от 1 до 500 символов.';
    if (!closesAt || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) invalid.closesAt = 'Укажите дату и время в будущем.';
    setErrors(invalid);
    if (Object.keys(invalid).length) return;
    const next = { key: crypto.randomUUID(), event: { question: q, resolutionCriteria: c, closesAt: date.toISOString() } };
    try { sessionStorage.setItem(storageKey(userId), JSON.stringify(next)); }
    catch { setMessage('Не удалось сохранить данные попытки. Разрешите хранение данных в браузере и попробуйте снова.'); return; }
    setAttempt(next);
    void send(next);
  }

  if (attempt) return <main id="main-content" tabIndex={-1} className="page-shell"><section className="content-card create-event">
    <h1>Создание события</h1>
    <p role="status">Результат предыдущей попытки пока неизвестен.</p>
    <p><strong>{attempt.event.question}</strong></p>
    <p>Повторная проверка использует те же данные и не создаст второе событие.</p>
    {message && <p role="alert">{message}</p>}
    <button className="primary-button" disabled={busy} onClick={() => void send(attempt)}>{busy ? 'Проверяем…' : 'Проверить создание'}</button>
  </section></main>;

  return <main id="main-content" tabIndex={-1} className="page-shell"><section className="content-card create-event">
    <Link to="/">← К событиям</Link>
    <h1>Создать событие</h1>
    <p>Задайте вопрос с ответом «Да» или «Нет» и укажите, как определить результат. Создание бесплатно.</p>
    <form onSubmit={submit} noValidate>
      <div className="field"><label htmlFor="event-question">Вопрос события</label>
        <textarea id="event-question" value={question} onChange={e => editDraft({ question: e.target.value })} aria-invalid={!!errors.question} aria-describedby={errors.question ? 'question-error' : undefined} />
        {errors.question && <p id="question-error" role="alert">{errors.question}</p>}</div>
      <div className="field"><label htmlFor="event-criteria">Условие определения результата</label>
        <textarea id="event-criteria" value={criteria} onChange={e => editDraft({ criteria: e.target.value })} aria-invalid={!!errors.resolutionCriteria} aria-describedby={errors.resolutionCriteria ? 'criteria-error' : undefined} />
        {errors.resolutionCriteria && <p id="criteria-error" role="alert">{errors.resolutionCriteria}</p>}</div>
      <div className="field"><label htmlFor="event-closes">Дата и время окончания торгов</label>
        <DateTimePicker value={closesAt} onChange={value => editDraft({ closesAt: value })} invalid={!!errors.closesAt} />
        <p id="date-hint">Время указано по часовому поясу вашего устройства.</p>
        {errors.closesAt && <p role="alert">{errors.closesAt}</p>}</div>
      {message && <p role="alert">{message}</p>}
      <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Создаём…' : 'Создать событие'}</button>
    </form>
  </section></main>;
}
