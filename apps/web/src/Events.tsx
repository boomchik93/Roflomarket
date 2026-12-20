import { PersonalResult } from './PersonalResult';
import { Countdown, Roflik, Skeleton, ThemeRoflik } from './MarketFeedback';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { EventDesk } from './EventDesk';
import { EventControls } from './EventControls';
import { watchQuotes } from './quoteStream';
import './events.css';
import './quote-pair.css';

type Side = 'YES' | 'NO';
type Ratio = { numerator: string; denominator: string };
export type MarketEvent = {
  id: string;
  creatorId?: string;
  question: string;
  creatorLogin?: string;
  resolutionCriteria: string;
  closesAt: string;
  closedAt: string | null;
  resultDeadline?: string | null;
  status: 'OPEN' | 'AWAITING_OUTCOME' | 'RESOLVED' | 'CANCELLED';
  outcome: Side | null;
  quotes: Record<Side, { unitPrice: Ratio; multiplier: Ratio }> | null;
};
type Feed = { items: MarketEvent[]; hasMore: boolean };
type State = 'loading' | 'error' | 'missing' | Feed | MarketEvent;
const labels = { YES: 'Да', NO: 'Нет' };
const statuses = { OPEN: 'Открыто', AWAITING_OUTCOME: 'Ожидает результата',
  CANCELLED: 'Отменено', RESOLVED: 'Завершено' };
const date = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

function coefficient(ratio: Ratio) {
  const d = BigInt(ratio.denominator);
  const value = (100n * BigInt(ratio.numerator) + d / 2n) / d;
  return '×' + value / 100n + ',' + String(value % 100n).padStart(2, '0');
}

function OutcomeLinks({ event, search, detail }: { event: MarketEvent; search: string; detail: boolean }) {
  const params = new URLSearchParams(search);
  const selected = params.get('outcome');
  const href = '/events/' + event.id;
  const quotes = event.quotes;
  if (!quotes) return null;
  return <>
      <div className={detail ? 'outcomes' : 'outcomes quote-pair'}>{(['YES','NO'] as const).map(side => {
        const query = new URLSearchParams(params);
        query.set('outcome', side);
        return <Link key={side} replace={detail} to={href + '?' + query} className={detail ? undefined : 'quote-pair-item'}
          data-outcome={side} aria-current={detail && selected === side || undefined}>
          {labels[side]} <b>{coefficient(quotes[side].multiplier)}</b>
        </Link>;
      })}</div>
      {detail && <p className="quote-note">Итоговый коэффициент зависит от суммы покупки. Выбор исхода не списывает средства.</p>}
  </>;
}

export function EventCard({ event, search = '', detail = false, stale = false, desk = false }: {
  desk?: boolean;
  event: MarketEvent; search?: string; detail?: boolean; stale?: boolean;
}) {
  const href = '/events/' + event.id;
  const time = event.closedAt ?? event.closesAt;
  const Heading = detail ? 'h1' : 'h2';
  return <article id={event.id} className={detail ? 'event-card detail' : 'event-card'}>
    {!detail && <span className="winter-card-glass" aria-hidden="true" />}
    <div className="event-meta">
      <span className={'status ' + event.status}>
        {event.status === 'AWAITING_OUTCOME' && <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"
          fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <circle cx="8" cy="8" r="6.25" />
          <path d="M8 4.5V8l2.4 1.4" />
        </svg>}
        {statuses[event.status]}
      </span>
      {desk ? event.status === 'OPEN' && <Countdown closesAt={event.closesAt}/> : <time dateTime={time}>{event.status === 'OPEN' ? 'До ' : ''}{date.format(new Date(time))}</time>}
    </div>
    <Heading>{detail ? event.question : <Link to={href + search}>{event.question}</Link>}</Heading>
    {desk && <div className="event-byline">
      {event.creatorLogin && <span>Автор · <b>{event.creatorLogin}</b></span>}
      <time dateTime={time}>Закрытие · {date.format(new Date(time))}</time>
    </div>}
    {detail && <><h2>Условие результата</h2><p>{event.resolutionCriteria}</p></>}
    {event.status !== 'OPEN' && <div className="closed-trading">
      <span className="closed-trading-icon" aria-hidden="true">
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="9" width="12" height="8" rx="2" />
          <path d="M7 9V6a3 3 0 0 1 6 0v3m-3 3v2" />
        </svg>
      </span>
      <div>
        <strong>Торги закрыты</strong>
        {event.status === 'AWAITING_OUTCOME' && <span>Ждём решения автора</span>}
        {event.status === 'CANCELLED' && <span>Событие отменено</span>}
        {event.status === 'RESOLVED' && event.outcome && <span>Итог — {labels[event.outcome]}</span>}
      </div>
    </div>}
    {!desk && event.status === 'OPEN' && event.quotes && <>
      <div className="quote-heading">
      <div className="quote-title">{stale ? 'Последние известные котировки' : 'Текущие котировки'}</div>
      <Countdown closesAt={event.closesAt}/>
      </div>
      <OutcomeLinks event={event} search={search} detail={detail}/>
    </>}
    {!desk && <div className="event-footer">
      {event.creatorLogin && <span className="event-author">Автор: {event.creatorLogin}</span>}
      {!detail && <Link className="more" to={href + search}>Подробнее <span aria-hidden="true">→</span></Link>}
    </div>}
  </article>;
}

function FilterMenu({ name, label, value, options }: { name: string; label: string; value: string; options: { value: string; label: string }[] }) {
  const [selected, setSelected] = useState(value);
  const details = useRef<HTMLDetailsElement>(null);
  const current = options.find(option => option.value === selected) ?? options[0];
  useEffect(() => {
    function closeOutside(event: Event) {
      const menu = details.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, []);
  return <details className="filter-menu" ref={details} onToggle={event => {
    const currentMenu = event.currentTarget;
    if (currentMenu.open) currentMenu.closest('form')?.querySelectorAll<HTMLDetailsElement>('details.filter-menu').forEach(menu => {
      if (menu !== currentMenu) menu.open = false;
    });
  }} onKeyDown={event => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const menu = event.currentTarget;
      menu.open = true;
      const buttons = Array.from(menu.querySelectorAll('button'));
      const i = buttons.indexOf(event.target as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : i < 0 ? options.indexOf(current) : (i + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
    if (event.key === 'Escape' && details.current?.open) {
      details.current.open = false;
      details.current.querySelector('summary')?.focus();
    }
  }}>
    <summary aria-label={label}>{current.label}</summary>
    <div className="filter-options" aria-label={label}>
      {options.map(option => <button key={option.value} type="button" aria-pressed={option.value === selected}
        onClick={() => { setSelected(option.value); if (details.current) details.current.open = false; details.current?.querySelector('summary')?.focus(); }}>
        {option.label}
      </button>)}
    </div>
    <input type="hidden" name={name} value={selected} />
  </details>;
}

function validEvent(event: MarketEvent) {
  if (!event || typeof event.id !== 'string' || typeof event.question !== 'string'
      || typeof event.resolutionCriteria !== 'string' || !Object.hasOwn(statuses, event.status)
      || !Number.isFinite(Date.parse(event.closedAt ?? event.closesAt))) return false;
  if (event.status !== 'OPEN') return event.quotes === null;
  return (['YES', 'NO'] as const).every(side => {
    const ratio = event.quotes?.[side]?.multiplier;
    return ratio && /^[1-9]\d*$/.test(ratio.numerator) && /^[1-9]\d*$/.test(ratio.denominator);
  });
}
export async function fetchEvents(path: string, signal: AbortSignal): Promise<State> {
  const res = await fetch(import.meta.env.BASE_URL + 'api' + path, { signal });
  if (!res.ok) {
    if (path.startsWith('/events/') && [400,404].includes(res.status)) return 'missing';
    return 'error';
  }
  const body = await res.json();
  if (path.startsWith('/events/')) return validEvent(body) && body.id === path.slice(8).toLowerCase() ? body : 'error';
  return Array.isArray(body?.items) && body.items.every(validEvent) && typeof body.hasMore === 'boolean'
    ? body : 'error';
}

export function EventView({ state, search, retry, stale, detail }: { detail?: boolean; state: State; search: string; retry: () => void; stale?: boolean }) {
  if (state === 'loading') return <Skeleton layout={detail ? 'detail' : 'feed'} label={detail ? 'Загружаем событие…' : 'Загружаем события…'} />;
  if (state === 'error') return <div className="market-state" role="alert"><Roflik mood="error"/>Не удалось загрузить данные. <button onClick={retry}>Повторить</button></div>;
  if (state === 'missing') return <div className="market-state"><Roflik mood="missing"/><h1>Событие не найдено</h1></div>;
  if (!('items' in state)) return <EventCard detail event={state} search={search} stale={stale} />;
  const params = new URLSearchParams(search);
  const page = Number(params.get('page') || 1);
  const link = (n: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(n));
    return '/?' + next;
  };
  return <>
    {!state.items.length && <p className="market-state" role="status"><Roflik mood="empty"/>Событий не найдено. <Link className="navigation-link" to="/">Показать все события</Link></p>}
    <div className="event-grid">{state.items.map(event => <EventCard key={event.id} event={event} search={search} stale={stale} />)}</div>
    {(page > 1 || state.hasMore) && <nav aria-label="Страницы">
      {page > 1 && <Link className="navigation-link" to={link(page-1)}>← Назад</Link>} Страница {page}
      {state.hasMore && <Link className="navigation-link" to={link(page+1)}>Далее →</Link>}
    </nav>}
  </>;
}

export function Events({ guest = false, balance, userId, onTradeExecuted, onSessionChanged }: { balance?: string; guest?: boolean; userId?: string; onTradeExecuted?: () => void; onSessionChanged?: () => void }) {
  const { id } = useParams();
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const detail = id !== undefined;
  const params = new URLSearchParams(search);
  params.delete('outcome');
  const feed = params.size ? '?' + params : '';
  const path = detail ? '/events/' + encodeURIComponent(id) : '/events' + feed;
  const refresh = useRef<() => void>(() => {});
  const [live, setLive] = useState<'connecting' | 'offline' | 'current' | 'refreshing' | 'failed'>('connecting');
  const [result, setResult] = useState<{ path: string; state: State }>();
  useEffect(() => {
    const controller = new AbortController();
    let connected = false;
    let running = false;
    let queued = false;
    const unseenTrades = new Set<string>();
    let ids: Set<string> | undefined;
    let retry: ReturnType<typeof setTimeout>;
    async function load() {
      if (running) { queued = true; return; }
      running = true;
      clearTimeout(retry);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      const state = await fetchEvents(path, signal).catch(() => 'error' as const);
      if (controller.signal.aborted) return;
      running = false;
      if (state === 'error') {
        if (!ids) setResult({ path, state });
        if (connected) setLive('failed');
        retry = setTimeout(load, 5000);
      } else {
        ids = typeof state === 'string' ? undefined :
          new Set(('items' in state ? state.items : [state]).map(item => item.id));
        // The GET snapshot may predate a trade for a card entering this page.
        if (ids && [...ids].some(id => unseenTrades.has(id))) {
          queued = true;
          if (connected) setLive('refreshing');
        }
        setResult({ path, state });
        if (connected && !queued) setLive('current');
      }
      unseenTrades.clear();
      if (queued) { queued = false; void load(); }
    }
    refresh.current = load;
    setLive('connecting');
    void load();
    const stop = watchQuotes((id, statusChanged) => {
      connected = true;
      // Status changes can move unseen events into a filtered or paginated feed.
      if (id && ids && !ids.has(id)) {
        if (detail) return;
        if (!statusChanged) {
          if (running) unseenTrades.add(id);
          return;
        }
      }
      if (id) setLive('refreshing');
      void load();
    }, () => {
      connected = false;
      setLive('offline');
    });
    return () => {
      controller.abort();
      clearTimeout(retry);
      stop();
    };
  }, [path, detail]);
  const loaded = result?.path === path && typeof result.state === 'object';
  useEffect(() => {
    if (loaded && !detail && hash) document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [loaded, detail, hash, path]);
  useEffect(() => {
    if (!result || result.path !== path || typeof result.state === 'string') return;
    const items = 'items' in result.state ? result.state.items : [result.state];
    const next = Math.min(...items.filter(item => item.status === 'OPEN').map(item => Date.parse(item.closesAt)));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => refresh.current(), Math.min(2147483647, Math.max(5000, next - Date.now() + 500)));
    return () => clearTimeout(timer);
  }, [result, detail, hash, path]);
  const item = detail && result?.path === path && typeof result.state === 'object' && !('items' in result.state) ? result.state : null;
  const collectQuotes = item?.status === 'OPEN';
  useEffect(() => {
    if (!collectQuotes) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh.current();
    }, 60_000);
    return () => clearInterval(timer);
  }, [collectQuotes, path]);
  return <main id="main-content" tabIndex={-1} className={detail ? 'events event-page' : 'events home'}>
    {detail ? <Link className="back navigation-link" to={'/' + feed + '#' + id}>← К списку событий</Link> : <>
      <div className="feed-heading">
        <h1>Лента событий</h1>
        {live === 'current' && <span className="live-tag">Обновляется онлайн</span>}
        <ThemeRoflik className="feed-roflik" />
        {!guest && <Link className="create-link" to="/events/new"><span aria-hidden="true">＋ </span>Создать событие</Link>}
      </div>
      {params.get('filter') !== 'finished' && <p className="feed-tip">
        <strong>Выберите «Да» или «Нет»</strong>{guest
          ? ', чтобы открыть условия. Для расчёта в игровых тугриках войдите в аккаунт.'
          : ' и укажите сумму. Тугрики спишутся только после подтверждения.'}
      </p>}
      <form key={feed} role="search" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const query = new URLSearchParams();
        data.forEach((value, key) => query.set(key, String(value)));
        navigate('/?' + query);
      }}>
        <label className="search-field">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/>
          </svg>
          <input type="search" name="q" maxLength={200} aria-label="Поиск событий" placeholder="Поиск событий" defaultValue={params.get('q') ?? ''} />
        </label>
        <FilterMenu name="filter" label="Статус" value={params.get('filter') ?? 'all'} options={[{ value: 'all', label: 'Все события' }, { value: 'open', label: 'Открытые' }, { value: 'finished', label: 'Завершённые' }]} />
        <FilterMenu name="sort" label="Сортировка" value={params.get('sort') ?? 'soon'} options={[{ value: 'soon', label: 'Сначала ближайшие' }, { value: 'late', label: 'Сначала поздние' }]} />
        <button>Применить</button>
      </form>
      {feed && <Link className="reset-feed" to="/">Сбросить фильтры</Link>}
    </>}
    {live !== 'current' && <p role="status">{live === 'connecting' ? 'Подключаем обновления котировок…'
      : live === 'refreshing' ? 'Обновляем котировки…'
      : live === 'offline' ? 'Связь потеряна. Котировки могут устареть. Восстанавливаем соединение…'
      : 'Не удалось обновить котировки. Повторяем запрос…'}</p>}
    {item ? <EventDesk key={item.id + ':' + userId} event={item} userId={userId} balance={balance}
      rates={item.quotes ? { YES: coefficient(item.quotes.YES.multiplier), NO: coefficient(item.quotes.NO.multiplier) } : null}
      stale={live !== 'current'} onExecuted={() => { refresh.current(); onTradeExecuted?.(); }}
      guestChoices={<OutcomeLinks event={item} search={search} detail/>}
      followUp={<>
        {userId && item.status === 'RESOLVED' && (item.outcome === 'YES' || item.outcome === 'NO') &&
          <PersonalResult eventId={item.id} userId={userId} winner={item.outcome}/>}
        {userId && item.creatorId === userId && <EventControls key={item.status} event={item} userId={userId}
          onChanged={() => refresh.current()} onExecuted={onTradeExecuted} onSessionChanged={onSessionChanged}/>}
      </>}>
      <EventCard event={item} detail desk/>
    </EventDesk> : <EventView detail={detail} state={result?.path === path ? result.state : 'loading'}
      search={search} retry={() => refresh.current()} stale={live !== 'current'} />}
  </main>;
}
