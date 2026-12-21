import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getPositions } from './api';
import type { MarketEvent } from './Events';
import { TradeForm } from './TradeForm';
import { QuoteHistory } from './QuoteHistory';
import './event-desk.css';

type Holdings = Record<'YES' | 'NO', string>;
type Props = {
  event: MarketEvent;
  rates: Holdings | null;
  userId?: string;
  balance?: string;
  stale: boolean;
  onExecuted: () => void;
  guestChoices: ReactNode;
  followUp: ReactNode;
  children: ReactNode;
};

function TradePanel({ children, mobileLabel, rates, positionSummary }: {
  children: ReactNode; mobileLabel: string; rates: Holdings | null; positionSummary: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLDivElement>(null);
  const [mobile, setMobile] = useState(() => window.matchMedia?.('(max-width: 800px)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 800px)');
    if (!media) return;
    function resize(e: MediaQueryListEvent) {
      panel.current?.close();
      setMobile(e.matches);
    }
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  useLayoutEffect(() => {
    const element = launcher.current;
    if (!mobile || !element) return;
    const root = document.documentElement;
    const syncHeight = () => root.style.setProperty('--site-order-height', `${Math.ceil(element.getBoundingClientRect().height)}px`);
    syncHeight();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncHeight);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--site-order-height');
    };
  }, [mobile]);
  return <aside className="order-panel">
    {mobile && <div className="order-launch" ref={launcher}>
      {rates && <div className="mobile-prices"><span>Да {rates.YES}</span><span>Нет {rates.NO}</span></div>}
      <button onClick={() => panel.current?.showModal()}>{mobileLabel}</button></div>}
    <dialog open={!mobile || undefined} ref={panel} aria-label="Сделка" onClick={e => {
      if (mobile && e.target === e.currentTarget) e.currentTarget.close();
    }}>
      {mobile && <div className="order-sheet-header">
        <span aria-hidden="true">Сделка</span>
        <button className="order-close" type="button" aria-label="Закрыть панель" onClick={() => panel.current?.close()}>×</button>
      </div>}
      <div className="order-body">
        {children}
      </div>
    </dialog>
    {positionSummary}
  </aside>;
}

export function EventDesk({ event, userId, balance, stale, rates, children, guestChoices, followUp, onExecuted }: Props) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const [positions, setPositions] = useState<Holdings | 'error' | null>(null);
  const [revision, refresh] = useState(0);
  const open = event.status === 'OPEN';
  const outcome = new URLSearchParams(search).get('outcome') === 'NO' ? 'NO' : 'YES';
  const quoteTitle = stale ? 'Последние известные котировки' : 'Текущие котировки';

  useEffect(() => {
    if (!open || !userId) return;
    const controller = new AbortController();
    getPositions(userId, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      const totals = { YES: '0', NO: '0' };
      for (const item of items) if (item.eventId === event.id) totals[item.outcome] = item.shares;
      setPositions(totals);
    }).catch(() => { if (!controller.signal.aborted) setPositions('error'); });
    return () => controller.abort();
  }, [event.id, userId, open, revision]);

  useEffect(() => {
    const reload = () => refresh(n => n + 1);
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, []);

  const holdings = positions && positions !== 'error' ? positions : undefined;
  const positionSummary = open && userId ? <section className="my-shares">
    <h2>Моя позиция</h2>
    {holdings ? <dl>{(['YES', 'NO'] as const).map(side =>
      <div key={side}><dt>{side === 'YES' ? 'Да' : 'Нет'}</dt><dd>{holdings[side]} долей</dd></div>)}</dl>
      : positions === 'error' ? <p>Не удалось загрузить доли. <button onClick={() => refresh(n => n + 1)}>Обновить</button></p>
      : <p role="status">Загружаем доли…</p>}
  </section> : null;
  return <div className={'event-desk' + (open ? (userId ? ' with-position' : '') : ' settled')}>
    <div className="event-story">
      {children}
      {open ? followUp : <aside className="event-follow-up" aria-label="Действия после закрытия торгов">{followUp}</aside>}
      <QuoteHistory event={event} initialSide={outcome} stale={stale}/>
    </div>
    {userId ? <TradePanel rates={stale ? null : rates} mobileLabel={open ? 'Купить или продать доли' : 'Статус сделки'} positionSummary={positionSummary}>
      <TradeForm eventId={event.id} userId={userId} closed={!open} balance={balance} holdings={holdings}
        rates={rates} quoteTitle={quoteTitle} initialOutcome={outcome}
        onOutcomeChange={nextSide => {
          const next = new URLSearchParams(search);
          next.set('outcome', nextSide);
          navigate({ pathname, search: '?' + next, hash }, { replace: true });
        }}
        onExecuted={() => { setPositions(null); refresh(n => n + 1); onExecuted(); }}/>
    </TradePanel> : open && <aside className="order-panel order-body guest-panel">
      <h2>Выберите исход</h2>
      <span>{quoteTitle}</span>
      {guestChoices}
      <Link className="guest-login" to="/login" state={{ from: pathname + search }}>Войдите, чтобы торговать</Link>
    </aside>}
  </div>;
}
