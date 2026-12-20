import { Countdown } from './MarketFeedback';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MarketEvent } from './Events';
import { MarketArt } from './MarketArt';
import './landing.css';

export function Guide() {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="guide-trigger" onClick={() => dialog.current?.showModal()}>
      <span aria-hidden="true">?</span> Как это работает
    </button>
    <dialog className="market-guide" ref={dialog} aria-labelledby="guide-title"
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div>
        <h2 id="guide-title">Как сделать прогноз</h2>
        <p>На Рофл-маркете используют игровые тугрики.</p>
        <ol>
          <li><strong>Откройте событие.</strong> Прочитайте условия и проверьте, когда закончатся торги.</li>
          <li><strong>Выберите «Да» или «Нет».</strong> Выбор откроет нужный исход. Тугрики останутся на балансе.</li>
          <li><strong>Проверьте расчёт.</strong> Войдите в аккаунт и укажите сумму. Итоговый коэффициент зависит от суммы покупки. Подтвердите сделку, если условия подходят.</li>
        </ol>
        <button className="primary-button" onClick={() => dialog.current?.close()}>Понятно</button>
      </div>
    </dialog>
  </>;
}

export function Spotlight({ events }: { events: MarketEvent[] }) {
  const [picked, pick] = useState('');
  const slides = events.filter(event => event.status === 'OPEN').slice(0, 5);
  const index = Math.max(0, slides.findIndex(event => event.id === picked));
  const event = slides[index];
  if (!event) return null;
  return <section className="spotlight" aria-label="События в фокусе">
    <MarketArt key={event.id} question={event.question}/>
    <div className="spotlight-info">
      <div className="spotlight-label">
        <svg width="17" height="17" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M12 0 2 12h7l-1 8 10-12h-7z"/></svg>
        В фокусе <Countdown closesAt={event.closesAt}/>
      </div>
      <div aria-live="polite" className="spotlight-title"><span key={event.id}>{event.question}</span></div>
      <Link to={'/events/' + event.id}>Открыть событие <span aria-hidden="true">→</span></Link>
    </div>
    {slides.length > 1 && <div className="slide-controls">
      {[-1, 1].map(step => <button key={step} type="button" aria-label={step < 0 ? 'Предыдущее событие' : 'Следующее событие'}
        onClick={() => pick(slides[(index + step + slides.length) % slides.length].id)}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d={step < 0 ? 'M11 3L5 9l6 6' : 'M7 3l6 6-6 6'}/>
        </svg>
      </button>)}
      <span>{index + 1} / {slides.length}</span>
    </div>}
  </section>;
}
