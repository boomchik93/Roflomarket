import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, createEvent, type NewEvent } from './api';
import './create-event.css';
import './quote-pair.css';
import { DateTimePicker, parseLocalDate } from './DateTimePicker';

type Attempt = { key: string; event: NewEvent };
type Draft = { question: string; criteria: string; closesAt: string };
type Errors = { question?: string; resolutionCriteria?: string; closesAt?: string };
const storageKey = (userId: string) => `roflomarket:create-event:${userId}`;
const draftKey = (userId: string) => `roflomarket:create-event-draft:${userId}`;
const displayDeadline = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset',
});

function EventPreview({ question, criteria, deadline }: { question: string; criteria: string; deadline: Date | null }) {
  const [expanded, setExpanded] = useState(false);
  return <aside className="create-preview" aria-labelledby="create-preview-heading" data-expanded={expanded}>
    <h2 id="create-preview-heading">
      <span className="preview-heading-desktop">Предпросмотр</span>
      <button type="button" className="preview-toggle" aria-expanded={expanded}
        aria-controls="create-preview-body" onClick={() => setExpanded(!expanded)}>
        Предпросмотр <span aria-hidden="true">{expanded ? '−' : '+'}</span>
      </button>
    </h2>
    <div id="create-preview-body" className="create-preview-body">
      {question ? <div className="create-preview-card">
        <h3>{question}</h3>
        <p className="create-preview-quote-label" id="create-preview-quote-label">Стартовые коэффициенты</p>
        <div className="create-preview-outcomes quote-pair" role="group" aria-labelledby="create-preview-quote-label">
          <span className="quote-pair-item" data-outcome="YES">Да <b>×2,00</b></span>
          <span className="quote-pair-item" data-outcome="NO">Нет <b>×2,00</b></span>
        </div>
        <dl>
          <div><dt>Как определится результат</dt><dd>{criteria || 'Условие пока не указано'}</dd></div>
          <div><dt>Закрытие торгов</dt><dd>{deadline
            ? <time dateTime={deadline.toISOString()}>{displayDeadline.format(deadline)}</time>
            : 'Дата и время пока не указаны'}</dd></div>
        </dl>
      </div> : <div className="create-preview-empty">
        <span className="create-preview-roflik" aria-hidden="true" />
        <p>Начните с вопроса, на который можно ответить «Да» или «Нет».</p>
        <p>Здесь появится карточка вашего события.</p>
      </div>}
    </div>
  </aside>;
}

function EventTimeline() {
  const [expanded, setExpanded] = useState(false);
  return <section className="create-timeline" aria-labelledby="create-timeline-heading" data-expanded={expanded}>
    <h2 id="create-timeline-heading">
      <span className="preview-heading-desktop">Что будет дальше</span>
      <button type="button" className="preview-toggle" aria-expanded={expanded}
        aria-controls="create-timeline-body" onClick={() => setExpanded(!expanded)}>
        Что будет дальше <span aria-hidden="true">{expanded ? '−' : '+'}</span>
      </button>
    </h2>
    <div id="create-timeline-body" className="create-timeline-body">
      <ol>
        <li><strong>После публикации</strong><p>Событие появится в ленте. Участники смогут покупать и продавать доли.</p></li>
        <li><strong>В выбранный срок</strong><p>Торги закроются, а событие перейдёт в статус «Ожидает результата».</p></li>
        <li><strong>После закрытия</strong><p>Вернитесь к событию и подтвердите «Да» или «Нет» по условиям из формы.</p></li>
      </ol>
      <div className="create-timeline-tip">
        <span className="create-preview-roflik" aria-hidden="true" />
        <p>Заранее укажите, где проверить результат.</p>
      </div>
    </div>
  </section>;
}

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
  const form = useRef<HTMLFormElement>(null);
  const focusInvalid = useRef(false);
  const sending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (!focusInvalid.current || !form.current) return;
    focusInvalid.current = false;
    form.current.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors, attempt]);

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
        if (error instanceof ApiError && error.code === 'INVALID_INPUT' && error.field === 'closesAt') {
          focusInvalid.current = true;
          setErrors({ closesAt: 'Укажите дату и время в будущем.' });
        } else setMessage('Не удалось создать событие. Проверьте данные и попробуйте ещё раз.');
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
    if (Object.keys(invalid).length) {
      focusInvalid.current = true;
      setErrors(invalid);
      return;
    }
    setErrors({});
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

  const selectedDate = parseLocalDate(closesAt);
  const deadline = Number.isFinite(selectedDate.getTime()) ? selectedDate : null;
  return <main id="main-content" tabIndex={-1} className="page-shell create-page">
    <header className="create-page-heading">
      <Link className="create-back-link" to="/">
        <span className="create-back-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12.5 8h-9m4-4-4 4 4 4"/>
          </svg>
        </span>
        К событиям
      </Link>
      <h1>Создать событие</h1>
      <p>Задайте вопрос с ответом «Да» или «Нет». Создание бесплатно.</p>
    </header>
    <div className="create-layout">
      <section className="content-card create-event" aria-label="Параметры события">
        <form ref={form} onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="event-question">Вопрос события</label>
            <textarea id="event-question" rows={2} value={question} onChange={e => editDraft({ question: e.target.value })}
              aria-invalid={!!errors.question} aria-describedby={errors.question ? 'question-hint question-error' : 'question-hint'} />
            <p className="create-hint" id="question-hint">Например, «Выпадет ли снег в Москве до воскресенья?»</p>
            {errors.question && <p id="question-error" role="alert">{errors.question}</p>}
          </div>
          <div className="field">
            <label htmlFor="event-criteria">Условие определения результата</label>
            <textarea id="event-criteria" rows={4} value={criteria} onChange={e => editDraft({ criteria: e.target.value })}
              aria-invalid={!!errors.resolutionCriteria} aria-describedby={errors.resolutionCriteria ? 'criteria-hint criteria-error' : 'criteria-hint'} />
            <p className="create-hint" id="criteria-hint">Например, ответ «Да», если официальная метеостанция зафиксирует снег до 23:59 воскресенья по московскому времени.</p>
            {errors.resolutionCriteria && <p id="criteria-error" role="alert">{errors.resolutionCriteria}</p>}
          </div>
          <div className="field create-deadline">
            <label htmlFor="event-closes">Дата и время окончания торгов</label>
            <DateTimePicker value={closesAt} onChange={value => editDraft({ closesAt: value })} invalid={!!errors.closesAt} />
            <p className="create-hint" id="date-hint">{deadline
              ? <time dateTime={deadline.toISOString()}>{displayDeadline.format(deadline)}</time>
              : 'Время указано по часовому поясу вашего устройства.'}</p>
            {errors.closesAt && <p id="date-error" role="alert">{errors.closesAt}</p>}
          </div>
          {message && <p role="alert">{message}</p>}
          <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Создаём…' : 'Создать событие'}</button>
        </form>
      </section>
      <div className="create-side">
        <EventPreview question={question.trim()} criteria={criteria.trim()} deadline={deadline} />
        <EventTimeline />
      </div>
    </div>
  </main>;
}
