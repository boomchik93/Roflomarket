import { PendingResults } from './PendingResults';
import { OperationHistory } from './OperationHistory';

export function App() {
  return (
    <main>
      <h1>Roflomarket</h1>
      <p>Учебный рынок предсказаний</p>
      <PendingResults />
      <OperationHistory />
    </main>
  );
}