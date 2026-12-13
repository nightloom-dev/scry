# Модуль infra

- Владелец: artem (см. OWNERS)
- Пути: `infra/`
- Контракты: `.env.example` (имена переменных)
- Связанные ADR: ADR-0003

## Назначение

`docker-compose.yml` (caddy, api ×2, worker, postgres:16, redis:7), `Caddyfile` (TLS, `/r/*`, Terms/Privacy),
`.env.example` без значений, деплой на VPS. SPEC: §5.11 (642–647), §5.9.2 (621–628), §14.2 (1123–1132).

## Публичный API

`docker compose -f infra/docker-compose.yml up`; переменные окружения из `.env.example`.

## Зависит от

VPS и домен (люди), секреты §5.9.2.

## Заметки для воркера

`gitleaks` чист; ни одного значения ключа в репо (AC-20).

## Лендинг (`infra/landing/`)

- Публичная страница SCRY: один статичный `index.html` (CSS и JS внутри, шрифты с Google Fonts) и `vercel.json` (заголовки `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` и `cleanUrls`). Без сборки, без `package.json`.
- Caddy не участвует: страницу хостит Vercel, её выкатывает workflow GitHub Actions на каждый пуш в main, который её трогает (`vercel deploy --prod` внутри `infra/landing/`); workflow добавляет задача scry-ub6.6 второй машины, пока его в репозитории нет.
- Скриншоты в git не лежат: workflow копирует `docs/screenshots/*.png` в `infra/landing/img/` (путь в `.gitignore`). Страница ссылается на `img/xray.png`, `img/discover.png`, `img/red-phone.png`.
- CSP задана тегом `<meta http-equiv>` в самой странице: скрипты и стили только inline, внешние хосты только шрифты Google и ссылки на GitHub.
- Локальный просмотр: `mkdir -p /tmp/lp/img && cp infra/landing/index.html /tmp/lp/ && cp docs/screenshots/*.png /tmp/lp/img/`, затем открыть `/tmp/lp/index.html` в браузере (или headless Chrome со `--screenshot`).
- Источник дизайна: прототип второй машины (naezo). Наши правки: заголовок и мета, CSP, убраны слова про прототип; тексты сверены с кодом (таблица эндпоинтов CoinGecko по `apps/server/src`, строки WebSocket заменены строкой про REST-опрос, защищённая покупка: порог 1% и 5% только в сторону худшей котировки, таблица делегата Escape Hatch, оговорка про devnet и комиссию до 1%, Red Phone: звонок не позже 4 с, SKR без домена и покупок); три реальных скриншота вместо пяти слотов. Полная таблица утверждений: комментарий к задаче scry-ub6.5.
- Проверка: `apps/server/src/landing.test.ts` (внешние хосты, якоря, слова-остатки, скриншоты, заголовки, содержимое каталога в git).
