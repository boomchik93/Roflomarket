import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  children: ReactNode;
};

function TradePanel({ children, mobileLabel, rates }: { children: ReactNode; mobileLabel: string; rates: Holdings | null }) {
  const panel = useRef<HTMLDialogElement>(null);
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
  return <aside className="order-panel">
    {mobile && <div className="order-launch">
      {rates && <div className="mobile-prices"><span>Да {rates.YES}</span><span>Нет {rates.NO}</span></div>}
      <button onClick={() => panel.current?.showModal()}>{mobileLabel}</button></div>}
    <dialog open={!mobile || undefined} ref={panel} aria-label="Сделка" onClick={e => {
      if (mobile && e.target === e.currentTarget) e.currentTarget.close();
    }}>
      <div className="order-body">
        {mobile && <button className="order-close" aria-label="Закрыть панель" onClick={() => panel.current?.close()}>×</button>}
        {children}
      </div>
    </dialog>
  </aside>;
}

export function EventDesk({ event, userId, balance, stale, rates, children, guestChoices, onExecuted }: Props) {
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
  return <div className={'event-desk' + (open ? '' : ' settled')}>
    <div className="event-story">
      {children}
      <QuoteHistory event={event} initialSide={outcome} stale={stale}/>
      {open && userId && <section className="my-shares">
        <h2>Моя позиция</h2>
        {holdings ? <dl>{(['YES', 'NO'] as const).map(side =>
          <div key={side}><dt>{side === 'YES' ? 'Да' : 'Нет'}</dt><dd>{holdings[side]} долей</dd></div>)}</dl>
          : positions === 'error' ? <p>Не удалось загрузить доли. <button onClick={() => refresh(n => n + 1)}>Обновить</button></p>
          : <p role="status">Загружаем доли…</p>}
      </section>}
    </div>
    {userId ? <TradePanel rates={stale ? null : rates} mobileLabel={open ? 'Купить или продать доли' : 'Статус сделки'}>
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
