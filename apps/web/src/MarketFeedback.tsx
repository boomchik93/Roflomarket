import { useContext, useEffect, useState } from 'react';
import roflik from './roflik.svg';
import { AtmosphereTheme } from './SiteAtmosphere';
import './market-feedback.css';

export function Roflik({ mood }: { mood: 'loading' | 'empty' | 'missing' | 'error' | 'buy' | 'sell' | 'win' | 'loss' }) {
  const winter = useContext(AtmosphereTheme) === 'winter';
  return <img className={'state-cat cat-' + mood} src={roflik + '#' + (winter ? 'winter-' : '') + mood}
    width="140" height="123" alt="" />;
}

export function ThemeRoflik({ className }: { className: string }) {
  const theme = useContext(AtmosphereTheme);
  const [pose, setPose] = useState({ theme, changing: false });
  if (pose.theme !== theme) setPose({ theme, changing: true });

  const scene = pose.changing
    ? (pose.theme === 'winter' ? '#feed-dress' : '#feed-undress')
    : (pose.theme === 'winter' ? '#winter' : '');

  return <span className={'theme-roflik ' + className} aria-hidden="true">
    <img key={scene} src={roflik + scene} alt="" />
  </span>;
}

function duration(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return Math.floor(hours / 24) + ' д ' + hours % 24 + ' ч';
  if (hours) return hours + ' ч ' + minutes % 60 + ' мин';
  return minutes + ' мин ' + String(seconds % 60).padStart(2, '0') + ' с';
}

export function Countdown({ closesAt }: { closesAt: string }) {
  const end = Date.parse(closesAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function sync() {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const left = end - current;
      if (left <= 0 || !Number.isFinite(left) || document.hidden) return;
      const step = left > 3600000 ? 60000 : 1000;
      timer = setTimeout(sync, left % step || (left === 3600000 || left === 86400000 ? 1000 : step));
    }
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [end]);

  const remaining = end - now;
  return <span className={remaining <= 3600000 ? 'trade-countdown urgent' : 'trade-countdown'} role="timer" aria-label="До закрытия торгов">
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <circle cx="10" cy="10" r="8"/><path d="M10 5v5l3 2"/>
    </svg>
    {remaining > 0 ? 'Осталось ' + duration(remaining) : 'Срок истёк'}
  </span>;
}

export function Skeleton({ label, layout = 'rows' }: {
  label: string; layout?: 'rows' | 'feed' | 'detail' | 'session';
}) {
  return <div role="status" className={'loading-shape shape-' + layout}>
    <span className="loading-label"><Roflik mood="loading"/>{label}</span>
    {Array.from({ length: layout === 'detail' || layout === 'session' ? 1 : 3 }, (_, i) =>
      <div key={i} aria-hidden="true"><span/><span/><span/><span/></div>)}
  </div>;
}
