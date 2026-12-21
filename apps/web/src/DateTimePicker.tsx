import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './date-time.css';

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
const display = (s: string) => s.replace(/^(\d{4})-(\d\d)-(\d\d)T/, '$3.$2.$1 ');
const calendarSteps = new Map([['ArrowLeft', -1], ['ArrowRight', 1], ['ArrowUp', -7], ['ArrowDown', 7]]);

export function parseLocalDate(value: string) {
  const iso = value.replace(/^(\d\d)\.(\d\d)\.(\d{4}) /, '$3-$2-$1T');
  const date = new Date(iso);
  // Reject rollover (e.g. 31 February) and missing hours during DST transitions.
  if (dayKey(date) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes()) !== iso)
    return new Date(NaN);
  return date;
}

type Props = { value: string; invalid: boolean; onChange: (value: string) => void };

export function DateTimePicker({ value, invalid, onChange }: Props) {
  const [opening, setOpening] = useState<'field' | 'calendar' | null>(null);
  const open = opening !== null;
  const calendarId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) setOpening(null);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  function close() {
    setOpening(null);
    input.current?.focus({ preventScroll: true });
  }
  return <div className="deadline" ref={root} onKeyDown={e => {
    if (e.key === 'Escape' && open) { e.preventDefault(); close(); }
  }}>
    <input id="event-closes" ref={input} value={display(value)} autoComplete="off"
      placeholder="дд.мм.гггг чч:мм" aria-invalid={invalid} aria-describedby={invalid ? "date-hint date-error" : "date-hint"}
      aria-haspopup="dialog" aria-controls={open ? calendarId : undefined} aria-expanded={open}
      onClick={() => { if (!open) setOpening('field'); }}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (open) root.current?.querySelector<HTMLButtonElement>('.calendar-grid button[tabindex="0"]')?.focus();
          else setOpening('calendar');
        }
      }}
      onChange={e => { setOpening(null); onChange(e.target.value); }} />
    <button className="calendar-toggle" type="button" aria-label="Календарь" aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? calendarId : undefined}
      onClick={() => { if (open) close(); else setOpening('calendar'); }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2"/>
      </svg>
    </button>
    {open && <Calendar id={calendarId} value={value} focusOnOpen={opening === 'calendar'} onPick={next => { onChange(next); close(); }} />}
  </div>;
}

function Calendar({ id, value, focusOnOpen, onPick }: { id: string; value: string; focusOnOpen: boolean; onPick: (value: string) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focusRequested = useRef(focusOnOpen);
  const [today] = useState(() => new Date());
  const [initial] = useState(() => {
    const saved = parseLocalDate(value);
    return saved > today ? saved : new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 12);
  });
  const [selected, select] = useState(dayKey(initial));
  const [activeDay, setActiveDay] = useState(initial);
  const [hour, setHour] = useState(pad(initial.getHours()));
  const [minute, setMinute] = useState(pad(initial.getMinutes()));
  const [error, setError] = useState(false);
  const year = activeDay.getFullYear(), index = activeDay.getMonth();
  const month = new Date(year, index, 1);
  const first = 1 - (month.getDay() + 6) % 7;
  const start = dayKey(today);
  const result = selected + 'T' + hour.padStart(2, '0') + ':' + minute.padStart(2, '0');
  useLayoutEffect(() => {
    const node = panel.current!;
    const rect = node.parentElement!.getBoundingClientRect();
    if (rect.top > window.innerHeight - rect.bottom) node.classList.add('above');
    node.scrollIntoView?.({ block: 'nearest' });
  }, []);
  useLayoutEffect(() => {
    if (focusRequested.current) {
      focusRequested.current = false;
      grid.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
    }
  }, [activeDay]);

  function chooseDay(date: Date, keepGridFocus = false) {
    select(dayKey(date));
    setError(false);
    focusRequested.current = keepGridFocus;
    setActiveDay(date);
  }

  function apply() {
    if (hour && minute && parseLocalDate(result).getTime() > Date.now()) onPick(result);
    else setError(true);
  }

  return <div id={id} ref={panel} role="dialog" aria-label="Окончание торгов" className="calendar"
    onChange={() => setError(false)} onKeyDown={e => {
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); apply(); }
    }}>
    <div className="calendar-dates">
      <div className="month-bar">
        <strong aria-live="polite">{month.toLocaleString('ru', { month: 'long' })} {year}</strong>
        {[-1, 1].map(step => <button key={step} type="button" aria-label={step < 0 ? 'Предыдущий месяц' : 'Следующий месяц'}
          disabled={step < 0 ? dayKey(month) <= start : year === 9999 && index === 11}
          onClick={() => {
            const next = new Date(year, index + step, 1, 12);
            setActiveDay(dayKey(next) < start ? today : next);
          }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d={step < 0 ? 'M10 3L5 8l5 5' : 'M6 3l5 5-5 5'}/>
          </svg>
        </button>)}
      </div>
      <div className="calendar-grid" ref={grid} onKeyDown={e => {
        const step = calendarSteps.get(e.key);
        if (step === undefined || !(e.target instanceof HTMLButtonElement)) return;
        e.preventDefault();
        const current = new Date(e.target.dataset.day + 'T12:00');
        const next = new Date(current.getFullYear(), current.getMonth(), current.getDate() + step, 12);
        if (dayKey(next) < start || next.getFullYear() > 9999) return;
        focusRequested.current = true;
        setActiveDay(next);
      }}>
        {['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day => <span key={day}>{day}</span>)}
        {Array.from({ length: 42 }, (_, i) => {
          const date = new Date(year, index, first + i);
          const key = dayKey(date);
          return <button type="button" key={key} data-day={key} disabled={key < start || date.getFullYear() > 9999}
            tabIndex={key === dayKey(activeDay) ? 0 : -1}
            aria-label={date.toLocaleDateString('ru', { dateStyle: 'long' })}
            aria-current={key === start ? 'date' : undefined} aria-pressed={key === selected}
            className={index === date.getMonth() ? '' : 'adjacent'}
            onClick={() => chooseDay(date, true)}>
            {date.getDate()}
          </button>;
        })}
      </div>
      <div className="shortcuts">
        {['Сегодня', 'Завтра', 'Через неделю'].map((label, i) => {
          const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + [0, 1, 7][i]);
          return <button key={label} type="button" aria-pressed={selected === dayKey(date)}
            onClick={() => chooseDay(date)}>
            {label}
          </button>;
        })}
      </div>
    </div>
    <div className="calendar-footer">
      <div className="calendar-time">
        <span>{new Date(selected + 'T12:00').toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
        <TimeField label="Часы" limit={24} value={hour} onChange={v => { setHour(v); setError(false); }} />
        <b>:</b>
        <TimeField label="Минуты" limit={60} value={minute} onChange={v => { setMinute(v); setError(false); }} />
      </div>
      {error && <p role="alert">Укажите дату и время в будущем.</p>}
      <div className="calendar-actions">
        <button type="button" onClick={() => onPick('')}>Очистить</button>
        <button type="button" onClick={apply}>Готово</button>
      </div>
    </div>
  </div>;
}

function TimeField({ label, limit, value, onChange }: {
  label: string; limit: number; value: string; onChange: (value: string) => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;
  const current = Number(value) < limit ? Number(value) : 0;

  useLayoutEffect(() => {
    const menu = list.current;
    if (!menu || active === null) return;
    const item = menu.children[active] as HTMLElement;
    menu.scrollTop = item.offsetTop - (menu.clientHeight - item.offsetHeight) / 2;
  }, [active]);

  function choose(n: number) {
    onChange(pad(n));
    setActive(null);
    field.current?.select();
  }

  return <div className="time-field">
    <input ref={field} role="combobox" aria-label={label} aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? id + '-' + active : undefined}
      inputMode="numeric" autoComplete="off" maxLength={2} value={value}
      onFocus={e => e.target.select()}
      onClick={e => { e.currentTarget.select(); setActive(open ? null : current); }}
      onBlur={() => {
        setActive(null);
        if (value.length === 1) onChange(pad(Number(value)));
      }}
      onChange={e => {
        setActive(null);
        if (/^\d{0,2}$/.test(e.target.value)) onChange(e.target.value);
      }}
      onKeyDown={e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setActive(active === null ? current : (active + (e.key === 'ArrowDown' ? 1 : -1) + limit) % limit);
        } else if (active !== null && (e.key === 'Enter' || e.key === 'Escape')) {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Enter') choose(active);
          else setActive(null);
        }
      }} />
    {open && <div ref={list} id={id} role="listbox" aria-label={label} className="time-options"
      onMouseDown={e => e.preventDefault()}>
      {Array.from({ length: limit }, (_, n) =>
        <div role="option" key={n} id={id + '-' + n} aria-selected={value !== '' && n === Number(value)}
          className={n === active ? 'highlight' : undefined} onClick={() => choose(n)}>
          {pad(n)}
        </div>)}
    </div>}
  </div>;
}
