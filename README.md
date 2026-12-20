# Roflomarket

Учебный рынок прогнозов на игровой валюте: участники создают события с исходами «Да» и «Нет», покупают и продают доли, а после завершения получают выплаты. Настоящие деньги не используются.

**[Открыть Roflomarket](https://semenovm.ru/roflomarket/)**

## Возможности

- Регистрация, вход и стартовый баланс 1000 тугриков.
- Создание событий, лента, поиск и просмотр подробностей.
- Покупка и продажа долей, обновление котировок через WebSocket.
- Баланс, открытые позиции и история операций в личном кабинете.
- Досрочное закрытие торгов автором, выбор исхода и выплаты; отмена события и возврат средств по принятой модели.

Расчёты выполняются на сервере целыми числами. Торговая модель, округление и правила отмены описаны в [docs/market-model.md](docs/market-model.md). Для авторского выбора результата предусмотрено 72 часа после закрытия; затем событие автоматически отменяется. Уведомления об ожидающих результата событиях доступны в приложении, без отправки email или push.

## Технологии и структура

React и TypeScript, Vite, единый сервер Node.js и TypeScript, PostgreSQL. Для сборки и запуска используются npm workspaces и Docker Compose.

```text
apps/web/       React-приложение
apps/gateway/   HTTP API, WebSocket, расчёты и миграции PostgreSQL
docs/           решения команды, описание API и развёртывания
openspec/       текстовые требования, задачи и процесс работы
```

## Локальный запуск

Нужны Node.js 24.15 или новее в ветке 24, npm и Docker с работающим Docker daemon. После клонирования репозитория в его корне:

```bash
npm ci
docker compose up -d --wait postgres
```

В первом терминале задайте подключение к локальной базе, примените миграции и запустите API.

macOS или Linux:

```bash
export DATABASE_URL='postgres://roflo:roflo@localhost:5432/roflo'
npm run migrate --workspace @roflomarket/gateway
npm run dev:gateway
```

PowerShell:

```powershell
$env:DATABASE_URL = 'postgres://roflo:roflo@localhost:5432/roflo'
npm run migrate --workspace @roflomarket/gateway
npm run dev:gateway
```

Во втором терминале запустите:

```bash
npm run dev:web
```

Откройте [http://localhost:5173](http://localhost:5173). Проверка сервера доступна по [http://localhost:3000/health](http://localhost:3000/health). Учётные данные в примере предназначены только для локальной разработки.

Для остановки локальной базы выполните `docker compose down`. Данные остаются в Docker volume; не используйте ключ `-v`, если хотите их сохранить.

## Проверки

```bash
npm run lint
npm run typecheck
npm test
npm run build
node scripts/check-team-tasks.mjs
```

Тесты с PostgreSQL создают и удаляют временные схемы. Для них используйте **отдельную тестовую базу**, а не публичную или рабочую. Один раз создайте её в локальном контейнере:

```bash
docker compose exec postgres createdb -U roflo roflo_test
```

На macOS или Linux запустите все тесты с тестовой базой так:

```bash
DATABASE_URL=postgres://roflo:roflo@localhost:5432/roflo_test npm test
```

В PowerShell задайте `$env:DATABASE_URL = 'postgres://roflo:roflo@localhost:5432/roflo_test'`, затем выполните `npm test`. Без `DATABASE_URL` тесты, которым нужна PostgreSQL, пропускаются. CI запускает проверки с отдельной базой.

## Документация и работа команды

- [Модель торговли и расчётов](docs/market-model.md)
- [API пользователей и событий](docs/users-events-api.md) · [API событий](docs/events-api.md) · [API торговли](docs/trades-api.md) · [История операций](docs/history-api.md)
- [Развёртывание](docs/deployment.md)
- [Требования](openspec/REQUIREMENTS.md) · [Задачи](openspec/TASKS.md) · [Командный процесс](openspec/WORKFLOW.md) · [План команды](docs/team-plan.md)

Папка `openspec/` содержит обычные Markdown-файлы; OpenSpec CLI не требуется. Изменения проходят через pull request, CI и ревью другого участника команды.
