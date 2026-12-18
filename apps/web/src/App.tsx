import { PendingResults } from './PendingResults';
import { OperationHistory } from './OperationHistory';
import { Events } from './Events';

export function App() {
  return <>
    <header className="market-header"><a href="/">Roflomarket</a></header>
    <main className="market">
      <PendingResults />
      <Events />
      <details className="market-history">
        <summary>История операций</summary>
        <OperationHistory />
      </details>
    </main>
  </>;
}
