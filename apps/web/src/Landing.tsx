import { useRef } from 'react';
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
