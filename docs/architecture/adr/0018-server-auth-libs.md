# ADR-0018: Библиотеки авторизации сервера — jose и @solana/wallet-standard-util

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: artem (лид)
- Задача: scry-2ez.10 (install, SIWS challenge/verify, JWT EdDSA + refresh)

## Контекст

§5.9.1 требует проверять вход функцией `verifySignIn` (официальный рецепт Solana Mobile), §5.9.2 — JWT
с подписью EdDSA и коротким сроком. В `deps.allow` нет ни библиотеки JWT, ни пакета с `verifySignIn`.

## Варианты

1. `jose` для JWT и `@solana/wallet-standard-util` для `verifySignIn` (типы входа и выхода —
   `@solana/wallet-standard-features`). Обе библиотеки — стандарт в своих областях, `jose` без зависимостей.
2. Написать JWT и разбор SIWS-сообщения самим на `node:crypto`: меньше зависимостей, но это код
   безопасности (сравнение алгоритма, сроки, разбор текста сообщения), ошибки в нём дороги.
3. `jsonwebtoken`: нет нормальной поддержки EdDSA, тянет зависимости.

## Решение

Вариант 1. В `apps/server` разрешены `jose`, `@solana/wallet-standard-util` и
`@solana/wallet-standard-features` (только типы). Алгоритм JWT фиксирован — EdDSA; токены с другим
`alg` отклоняются. Свой разбор SIWS-сообщения и своя реализация JWT не пишутся.

## Последствия

- Инварианты: без новой машинной проверки; ревьюер сверяет, что проверка подписи входа идёт через
  `verifySignIn`, а JWT — через `jose` с явным списком алгоритмов.
- Зависимости (deps.allow): `jose`, `@solana/wallet-standard-util`, `@solana/wallet-standard-features`
  с меткой ADR-0018.
- Затронутые модули и контракты: server. Контракт `@scry/shared` не меняется.
