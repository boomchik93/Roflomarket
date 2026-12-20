import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { TradeForm } from './TradeForm';
import { EventControls } from './EventControls';
import { watchQuotes } from './quoteStream';
import './events.css';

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

export function EventCard({ event, search = '', detail = false, stale = false }: {
  event: MarketEvent; search?: string; detail?: boolean; stale?: boolean;
}) {
  const params = new URLSearchParams(search);
  const selected = params.get('outcome');
  const href = '/events/' + event.id;
  const quotes = event.quotes;
  const time = event.closedAt ?? event.closesAt;
  const Heading = detail ? 'h1' : 'h2';
  return <article id={event.id} className={detail ? 'event-card detail' : 'event-card'}>
    <div className="event-meta">
      <span className={'status ' + event.status}>{statuses[event.status]}</span>
      <time dateTime={time}>{event.status === 'OPEN' ? 'До ' : ''}{date.format(new Date(time))}</time>
    </div>
    <Heading>{detail ? event.question : <Link to={href + search}>{event.question}</Link>}</Heading>
    {detail && <><h2>Условие результата</h2><p>{event.resolutionCriteria}</p></>}
    {event.outcome && <strong>Итог — {labels[event.outcome]}</strong>}
    {event.status === 'CANCELLED' && <p>Событие отменено. Торги закрыты.</p>}
    {event.status === 'AWAITING_OUTCOME' && <p>Торги закрыты. Ждём решения автора.</p>}
    {event.status === 'OPEN' && quotes && <>
      <div className="quote-title">{stale ? 'Последние известные котировки' : 'Текущие котировки'}</div>
      <div className="outcomes">{(['YES','NO'] as const).map(side => {
        const query = new URLSearchParams(params);
        query.set('outcome', side);
        return <Link key={side} replace={detail} to={href + '?' + query} aria-current={detail && selected === side || undefined}>
          {labels[side]} <b>{coefficient(quotes[side].multiplier)}</b>
        </Link>;
      })}</div>
      {detail && <p className="quote-note">Итоговый коэффициент зависит от суммы покупки. Выбор исхода не списывает средства.</p>}
    </>}
    <div className="event-footer">
      {event.creatorLogin && <span className="event-author">Автор: {event.creatorLogin}</span>}
      {!detail && <Link className="more" to={href + search}>Подробнее <span aria-hidden="true">→</span></Link>}
    </div>
  </article>;
}

function FilterMenu({ name, label, value, options }: { name: string; label: string; value: string; options: { value: string; label: string }[] }) {
  const [selected, setSelected] = useState(value);
  const details = useRef<HTMLDetailsElement>(null);
  const current = options.find(option => option.value === selected) ?? options[0];
  return <details className="filter-menu" ref={details} onToggle={event => {
    const currentMenu = event.currentTarget;
    if (currentMenu.open) currentMenu.closest('form')?.querySelectorAll<HTMLDetailsElement>('details.filter-menu').forEach(menu => {
      if (menu !== currentMenu) menu.open = false;
    });
  }} onKeyDown={event => {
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

export function EventView({ state, search, retry, stale }: { state: State; search: string; retry: () => void; stale?: boolean }) {
  if (state === 'loading') return <p role="status">Загружаем события…</p>;
  if (state === 'error') return <div role="alert">Не удалось загрузить данные. <button onClick={retry}>Повторить</button></div>;
  if (state === 'missing') return <h1>Событие не найдено</h1>;
  if (!('items' in state)) return <EventCard detail event={state} search={search} stale={stale} />;
  const params = new URLSearchParams(search);
  const page = Number(params.get('page') || 1);
  const link = (n: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(n));
    return '/?' + next;
  };
  return <>
    {!state.items.length && <p role="status">Событий не найдено. <Link to="/">Показать все события</Link></p>}
    <div className="event-grid">{state.items.map(event => <EventCard key={event.id} event={event} search={search} stale={stale} />)}</div>
    {(page > 1 || state.hasMore) && <nav aria-label="Страницы">
      {page > 1 && <Link to={link(page-1)}>← Назад</Link>} Страница {page}
      {state.hasMore && <Link to={link(page+1)}>Далее →</Link>}
    </nav>}
  </>;
}

export function Events({ guest = false, userId, onTradeExecuted, onSessionChanged }: { guest?: boolean; userId?: string; onTradeExecuted?: () => void; onSessionChanged?: () => void }) {
  const { id } = useParams();
  const { search, hash, pathname } = useLocation();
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
  return <main id="main-content" tabIndex={-1} className="events">
    {detail ? <Link className="back" to={'/' + feed + '#' + id}>← К списку событий</Link> : <>
      <div className="feed-heading">
        <h1>Лента событий</h1>
        {guest && <Link to="/register">Создать аккаунт</Link>}
        {!guest && <Link to="/events/new">Создать событие</Link>}
      </div>
      <form key={feed} role="search" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const query = new URLSearchParams();
        data.forEach((value, key) => query.set(key, String(value)));
        navigate('/?' + query);
      }}>
        <input type="search" name="q" maxLength={200} aria-label="Поиск событий" placeholder="Поиск событий" defaultValue={params.get('q') ?? ''} />
        <FilterMenu name="filter" label="Статус" value={params.get('filter') ?? 'all'} options={[{ value: 'all', label: 'Все события' }, { value: 'open', label: 'Открытые' }, { value: 'finished', label: 'Завершённые' }]} />
        <FilterMenu name="sort" label="Сортировка" value={params.get('sort') ?? 'soon'} options={[{ value: 'soon', label: 'Сначала ближайшие' }, { value: 'late', label: 'Сначала поздние' }]} />
        <button>Применить</button>
      </form>
    </>}
    {live !== 'current' && <p role="status">{live === 'connecting' ? 'Подключаем обновления котировок…'
      : live === 'refreshing' ? 'Обновляем котировки…'
      : live === 'offline' ? 'Связь потеряна. Котировки могут устареть. Восстанавливаем соединение…'
      : 'Не удалось обновить котировки. Повторяем запрос…'}</p>}
    <EventView state={result?.path === path ? result.state : 'loading'} search={search} retry={() => refresh.current()} stale={live !== 'current'} />
    {detail && userId && result?.path === path && typeof result.state === 'object' && !('items' in result.state) && result.state.creatorId === userId &&
      <EventControls key={userId + ':' + result.state.id + ':' + result.state.status} event={result.state} userId={userId} onChanged={() => refresh.current()} onExecuted={onTradeExecuted} onSessionChanged={onSessionChanged} />}
    {detail && result?.path === path && typeof result.state === 'object' && !('items' in result.state) && (
      userId ? <TradeForm eventId={result.state.id} userId={userId} closed={result.state.status !== 'OPEN'}
        initialOutcome={new URLSearchParams(search).get('outcome') === 'NO' ? 'NO' : 'YES'}
        onOutcomeChange={outcome => {
          const next = new URLSearchParams(search);
          next.set('outcome', outcome);
          navigate({ pathname, search: '?' + next, hash }, { replace: true });
        }}
        onExecuted={() => { refresh.current(); onTradeExecuted?.(); }} />
        : result.state.status === 'OPEN' && <p><Link to="/login" state={{ from: pathname + search }}>Войдите, чтобы торговать</Link></p>
    )}
  </main>;
}
