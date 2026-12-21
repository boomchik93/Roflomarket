import { useEffect, useRef, useState } from 'react';
import { getSession, request } from './api';
import { subscribeToAuthenticationChanges } from './authEvents';
import { Roflik } from './MarketFeedback';
import { positive } from './trades';
import type { HistoryPage } from './OperationHistory';

type Side = 'YES' | 'NO';
type Props = { eventId: string; userId: string; winner: Side };
type Settlement = { paid: bigint; lost: bigint };

// Settled positions disappear from /me/positions. Only a complete history can
// distinguish losing shares from those sold before settlement.
export async function readSettlement({ eventId, userId, winner }: Props, signal: AbortSignal): Promise<Settlement> {
  const held = { YES: 0n, NO: 0n };
  const cursors = new Set<string>();
  let paid = 0n;
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ limit: '50' });
    if (cursor) params.set('cursor', cursor);
    const page = await request('/me/history?' + params, { signal }) as HistoryPage;
    if (page.ownerId !== userId || !Array.isArray(page.items)) throw new Error();
    for (const item of page.items) {
      if (item.eventId !== eventId) continue;
      const side = item.outcome;
      if (side !== 'YES' && side !== 'NO') throw new Error();
      if (item.kind === 'PAYOUT' && side === winner && positive(item.amount)) {
        paid += BigInt(item.amount);
      } else if ((item.kind === 'BUY' || item.kind === 'SELL') && positive(item.shares)) {
        held[side] += BigInt(item.shares) * (item.kind === 'BUY' ? 1n : -1n);
      } else throw new Error();
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (!cursor || typeof cursor !== 'string' || cursors.has(cursor)) throw new Error();
      cursors.add(cursor);
    }
  } while (cursor);
  const lost = held[winner === 'YES' ? 'NO' : 'YES'];
  if (lost < 0n || held[winner] !== paid || (await getSession())?.id !== userId) throw new Error();
  return { paid, lost };
}

export function PersonalResult(props: Props) {
  const [state, setState] = useState<'idle' | 'loading' | 'error' | Settlement>('idle');
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const unsubscribe = subscribeToAuthenticationChanges(() => {
      current.current?.abort();
      setState('idle');
    });
    return () => { unsubscribe(); current.current?.abort(); };
  }, []);

  async function show() {
    const controller = new AbortController();
    current.current = controller;
    setState('loading');
    try {
      const result = await readSettlement(props, controller.signal);
      if (!controller.signal.aborted) setState(result);
    } catch {
      if (!controller.signal.aborted) setState('error');
    }
  }

  if (typeof state === 'string') return <div className="personal-result">
    {state === 'error' && <p role="alert">Не удалось проверить результат.</p>}
    <button type="button" disabled={state === 'loading'} onClick={show}>
      {state === 'loading' ? 'Проверяем операции…' : state === 'error' ? 'Повторить' : 'Показать мой результат'}
    </button>
  </div>;
  const yes = props.winner === 'YES';
  return <section className="personal-result" role="status" aria-label="Мой результат">
    {state.paid > 0n && <div><Roflik mood="win"/><strong>Выигрыш по исходу «{yes ? 'Да' : 'Нет'}»</strong>
      <p>Выплата — {String(state.paid)} туг.</p></div>}
    {state.lost > 0n && <div><Roflik mood="loss"/><strong>Исход «{yes ? 'Нет' : 'Да'}» не сыграл</strong>
      <p>Долей без выплаты — {String(state.lost)}</p></div>}
    {!state.paid && !state.lost && <p>На момент расчёта у вас не было долей.</p>}
  </section>;
}
