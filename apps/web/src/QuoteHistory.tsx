import { useEffect, useState } from 'react';
import type { MarketEvent } from './Events';
import './quote-history.css';

type Side = 'YES' | 'NO';
type Point = { at: number; YES: number; NO: number };
type History = Record<string, Point[]>;

const storageKey = 'roflomarket:observed-quotes:v1';
const maxPoints = 240;
const maxEvents = 30;
const numberFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function isPoint(value: unknown): value is Point {
  if (!value || typeof value !== 'object') return false;
  const point = value as Partial<Point>;
  return typeof point.at === 'number' && Number.isFinite(point.at) &&
    point.at > 0 && point.at <= Date.now() &&
    typeof point.YES === 'number' && Number.isFinite(point.YES) && point.YES >= 1 &&
    typeof point.NO === 'number' && Number.isFinite(point.NO) && point.NO >= 1;
}

function readHistory(): History {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored)
      .filter(([, values]) => Array.isArray(values))
      .map(([id, values]) => [id, values.filter(isPoint).sort((a: Point, b: Point) => a.at - b.at).slice(-maxPoints)]));
  } catch {
    return {};
  }
}

function appendPoint(points: Point[], point: Point): Point[] {
  const last = points.at(-1);
  if (last?.at === point.at) return [...points.slice(0, -1), point];
  if (last && last.YES === point.YES && last.NO === point.NO && point.at - last.at < 60_000) return points;
  return [...points, point].sort((a, b) => a.at - b.at).slice(-maxPoints);
}

function saveHistory(history: History, id: string, points: Point[]) {
  try {
    const recent = Object.entries({ ...history, [id]: points })
      .sort((a, b) => (b[1].at(-1)?.at ?? 0) - (a[1].at(-1)?.at ?? 0))
      .slice(0, maxEvents);
    localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(recent)));
  } catch {
    // Chart remains available for the current page if storage is unavailable.
  }
}

function coefficient(quote: NonNullable<MarketEvent['quotes']>[Side]): number {
  return Number(quote.multiplier.numerator) / Number(quote.multiplier.denominator);
}

export function QuoteHistory({ event, initialSide, stale }: {
  event: MarketEvent; initialSide: Side; stale: boolean;
}) {
  const [side, setSide] = useState(initialSide);
  const [points, setPoints] = useState(() => readHistory()[event.id] ?? []);
  const [selectedAt, setSelectedAt] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${import.meta.env.BASE_URL}api/events/${encodeURIComponent(event.id)}/quote-history`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then((data: unknown) => {
        if (controller.signal.aborted || !data || typeof data !== 'object' || !('items' in data) || !Array.isArray(data.items)) return;
        const serverPoints = data.items.filter(isPoint);
        setPoints(previous => {
          const merged = new Map<number, Point>();
          for (const point of [...serverPoints, ...previous]) merged.set(point.at, point);
          return [...merged.values()].sort((a, b) => a.at - b.at).slice(-maxPoints);
        });
      }).catch(() => { /* Keep locally observed quotes if history is unavailable. */ });
    return () => controller.abort();
  }, [event.id]);

  useEffect(() => {
    if (!event.quotes || event.status !== 'OPEN') return;
    const snapshot = { at: Date.now(), YES: coefficient(event.quotes.YES), NO: coefficient(event.quotes.NO) };
    if (!isPoint(snapshot)) return;
    // Each event object comes from a successful API response; WS notifications
    // trigger a refresh through Events.tsx. Do not generate intermediate prices.
    const stored = readHistory();
    setPoints(previous => {
      const merged = new Map<number, Point>();
      for (const point of [...previous, ...(stored[event.id] ?? [])]) merged.set(point.at, point);
      return appendPoint([...merged.values()].sort((a, b) => a.at - b.at), snapshot);
    });
  }, [event]);

  useEffect(() => {
    if (points.length) saveHistory(readHistory(), event.id, points);
  }, [event.id, points]);

  if (event.status !== 'OPEN' && !points.length) return null;
  const last = points.at(-1);
  const active = points.find(point => point.at === selectedAt) ?? last;
  const width = 560, height = 172, padding = 8;
  const values = points.map(point => point[side]);
  const minimum = values.length ? Math.min(...values) : 1;
  const maximum = values.length ? Math.max(...values) : 2;
  const margin = Math.max((maximum - minimum) * .16, maximum * .025, .02);
  const lower = Math.max(1, minimum - margin), upper = maximum + margin;
  const firstAt = points[0]?.at ?? 0;
  const range = (last?.at ?? firstAt) - firstAt;
  const x = (point: Point) => range ? padding + (point.at - firstAt) / range * (width - 2 * padding) : width / 2;
  const y = (point: Point) => height - padding - (point[side] - lower) / (upper - lower) * (height - 2 * padding);
  const line = points.map((point, index) => (index ? 'L' : 'M') + x(point) + ',' + y(point)).join(' ');

  return <section className="quote-history" aria-labelledby="quote-history-heading">
    <div className="history-heading">
      <h2 id="quote-history-heading">{event.status === 'OPEN' ? 'История котировок' : 'Архив котировок'}</h2>
      <div className="history-switch" aria-label="Исход графика">
        {(['YES', 'NO'] as const).map(value =>
          <button key={value} type="button" aria-label={value === 'YES' ? 'График Да' : 'График Нет'} aria-pressed={side === value}
            onClick={() => { setSide(value); setSelectedAt(null); }}>{value === 'YES' ? 'Да' : 'Нет'}</button>)}
      </div>
    </div>
    <div className="history-value">
      <strong>{active ? numberFormat.format(active[side]) + '×' : '—'}</strong>
      <span>{active ? timeFormat.format(active.at) : 'Ожидаем котировки'}</span>
      {stale && event.status === 'OPEN' && <span className="history-offline">Последние данные</span>}
    </div>
    {points.length > 0 && <>
      <div className="history-plot">
        <div className="history-axis" aria-hidden="true">
          {[upper, (lower + upper) / 2, lower].map(value => <span key={value}>{numberFormat.format(value)}</span>)}
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
          role="img" aria-label={`График исхода ${side === 'YES' ? 'Да' : 'Нет'}, наблюдений: ${points.length}`}
          onPointerLeave={() => setSelectedAt(null)}>
          {[padding, height / 2, height - padding].map(row =>
            <path key={row} d={`M0 ${row}H${width}`} className="history-gridline" />)}
          {points.length > 1 && <path d={line} className="history-line" vectorEffect="non-scaling-stroke" />}
          {active && <path d={`M${x(active)} 0V${height}`} className="history-crosshair" />}
          {points.map(point =>
            <circle key={point.at} cx={x(point)} cy={y(point)} r={point === active ? 5 : 2.5}
              className="history-dot" onPointerEnter={() => setSelectedAt(point.at)}>
              <title>{timeFormat.format(point.at)} — {numberFormat.format(point[side])}×</title>
            </circle>)}
        </svg>
      </div>
      <div className="history-dates">
        <span>{timeFormat.format(firstAt)}</span>
        {range > 0 && <span>{timeFormat.format(last!.at)}</span>}
      </div>
    </>}
    <p className="history-note">
      {points.length < 2 && (event.status === 'OPEN'
        ? 'Линия появится после следующего наблюдения котировки. '
        : 'До закрытия торгов сохранена одна котировка. ')}
      История сделок и наблюдений в этом браузере. Котировки между снимками могут отличаться.
    </p>
  </section>;
}
