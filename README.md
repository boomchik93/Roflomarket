# Roflomarket

Учебный проект команды: рынок предсказаний на игровой валюте. Планируемый стек — React и TypeScript, единый бэкенд Node.js и TypeScript, PostgreSQL.

## Работа с Codex

1. Клонируйте новый репозиторий команды и откройте его в Codex.
2. Напишите **«Начни мою работу»**. Агент спросит имя, если оно ещё не указано, и найдёт доступную задачу.
3. Проверьте подготовленный им pull request и результаты CI. Другой участник проводит code review и фиксирует ручные проверки.

[Правила работы](openspec/WORKFLOW.md) · [Очередь задач](openspec/TASKS.md) · [Требования](openspec/REQUIREMENTS.md) · [План команды](docs/team-plan.md)

Папка `openspec` содержит обычные текстовые файлы. Установка OpenSpec CLI не требуется. Для работы с GitHub и Figma у участников должен быть настроен доступ к соответствующим сервисам.

## Локальный запуск

Нужны Node.js 24, npm и Docker с работающим Docker daemon. После клонирования:

```bash
npm ci
docker compose up -d
```

Запусти в двух терминалах `npm run dev:gateway` и `npm run dev:web`. Gateway доступен на http://localhost:3000/health, интерфейс Vite — на http://localhost:5173. Vite проксирует `/health` на gateway. Это только технический каркас, а не готовый продукт.

PostgreSQL доступен для локальной разработки по адресу `postgres://roflo:roflo@localhost:5432/roflo`; учётные данные предназначены только для локального запуска. Не храните настоящие секреты в репозитории.

Перед запуском gateway задайте `DATABASE_URL` и примените схему S01. В PowerShell:

```powershell
$env:DATABASE_URL = 'postgres://roflo:roflo@localhost:5432/roflo'
npm run migrate --workspace @roflomarket/gateway
npm run dev:gateway
```

Для публичного запуска установите `NODE_ENV=production` и `APP_ORIGIN` в точный HTTPS-адрес интерфейса. Сервер выставляет Secure для cookie и проверяет Origin запросов. Прокси должен передавать исходный Origin. Полноценная публичная конфигурация согласуется с командой.

Тест S01 использует `DATABASE_URL`, создаёт отдельную временную схему и удаляет её после проверки. Для тестов нужна отдельная база с правом создавать схемы. Без `DATABASE_URL` тест подключения и тест S01 пропускаются.

```bash
npm run lint
npm run typecheck
npm test
npm run build
DATABASE_URL=postgres://roflo:roflo@localhost:5432/roflo npm test
```

Последняя команда дополнительно проверяет соединение с PostgreSQL. Без `DATABASE_URL` этот тест пропускается; в CI он выполняется с отдельной тестовой базой. Остановить базу можно командой `docker compose down`; данные сохраняются в Docker volume.

## Границы работ

M02 предоставляет инфраструктуру, а не продуктовые сценарии: Соня разрабатывает API пользователей и событий в S00/S01, Полина — клиентскую структуру, маршрутизацию и вход в P00/P01. Каркас и границы требуют их ревью и согласования; в M02 нет финансовых правил и доменных моделей.
