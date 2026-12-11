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
