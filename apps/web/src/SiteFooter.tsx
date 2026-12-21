import { useLayoutEffect, useRef } from 'react';
import './site-footer.css';

const notes = [
  'Все совпадения случайны',
  'Тугрики — игровые фантики',
  'Тугрики нельзя обменять на деньги',
  'Прогнозы — для развлечения',
  'Сначала условия, потом прогноз',
  'Коэффициенты могут меняться',
  'Булочку за тугрики не купишь',
  'Даже Рофлик не знает будущего',
];

export function SiteFooter() {
  const footer = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = footer.current;
    if (!element) return;
    const root = document.documentElement;
    const syncHeight = () => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      if (height > 0) root.style.setProperty('--site-footer-height', `${height}px`);
    };
    syncHeight();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncHeight);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--site-footer-height');
    };
  }, []);

  return <footer className="site-footer" ref={footer}>
    <p className="visually-hidden">{notes.join('. ')}.</p>
    <div className="footer-ticker" aria-hidden="true">
      <div className="footer-track">
        {[0, 1].map(copy => <div key={copy} className="footer-notes">
          {notes.map(note => <span key={note}>{note}</span>)}
        </div>)}
      </div>
    </div>
  </footer>;
}
