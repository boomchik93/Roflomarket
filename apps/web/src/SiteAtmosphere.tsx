import { createContext, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import './site-atmosphere.css';

type Theme = 'regular' | 'winter';
const themeKey = 'roflomarket:atmosphere';
export const AtmosphereTheme = createContext<Theme>('regular');

export function useAtmosphere() {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem(themeKey) === 'winter' ? 'winter' : 'regular'; }
    catch { return 'regular'; }
  });
  const requestedTheme = useRef(theme);
  function chooseTheme(next: Theme) {
    if (requestedTheme.current === next) return;
    requestedTheme.current = next;

    function applyTheme() {
      if (requestedTheme.current !== next) return;
      setTheme(next);
      try { localStorage.setItem(themeKey, next); }
      catch { /* The selected mode remains active for the current visit. */ }
    }

    if (document.startViewTransition && window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      document.startViewTransition(() => flushSync(applyTheme));
    } else {
      applyTheme();
    }
  }
  return { theme, chooseTheme };
}

export function AtmosphereToggle({ theme, chooseTheme }: {
  theme: Theme; chooseTheme: (theme: Theme) => void;
}) {
  return <div className="atmosphere-toggle" role="group" aria-label="Анимация фона">
      <button type="button" aria-pressed={theme === 'regular'} onClick={() => chooseTheme('regular')}>
        Обычный
      </button>
      <button type="button" aria-pressed={theme === 'winter'} onClick={() => chooseTheme('winter')}>
        <span aria-hidden="true">❄</span> Зимний
      </button>
  </div>;
}

function makeFlakes(count: number, near: boolean) {
  return Array.from({ length: count }, (_, index) => {
    const duration = near ? 8 + index * 7 % 9 : 18 + index * 7 % 14;
    const direction = index % 3 === 0 ? -1 : 1;
    const size = near ? 12 + index * 5 % 12 : 3 + index * 3 % 5;
    return {
      '--flake-x': `${(index * 37 + (near ? 18 : 4)) % 100}%`,
      '--flake-size': `${size}px`,
      '--flake-speed': `${duration}s`,
      '--flake-delay': `-${(index * 17 % 97) / 97 * duration}s`,
      '--flake-drift': `${direction * (3 + index % 10)}vw`,
      '--flake-sway': `${direction * (12 + index * 7 % 28)}px`,
    } as CSSProperties;
  });
}

const distantFlakes = makeFlakes(45, false);
const nearFlakes = makeFlakes(16, true);

function Snow({ near = false }: { near?: boolean }) {
  const flakes = near ? nearFlakes : distantFlakes;
  return <div className={`winter-snow ${near ? 'snow-near' : 'snow-distant'}`} aria-hidden="true">
    {flakes.map((style, index) => <span key={index} className="snow-trajectory" style={style}>
      <span className="snow-particle">{near && '❄'}</span>
    </span>)}
  </div>;
}

export function SiteAtmosphere({ theme, children }: { theme: Theme; children: ReactNode }) {
  return <AtmosphereTheme.Provider value={theme}>
    <div className="site-atmosphere" data-atmosphere={theme}>
      <div className="atmosphere-background" aria-hidden="true" />
      {theme === 'winter' && <><Snow /><Snow near /></>}
      {children}
    </div>
  </AtmosphereTheme.Provider>;
}
