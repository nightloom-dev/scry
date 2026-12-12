# ADR-0007: ack инцидента принимает installToken

- Статус: proposed (ждёт artem: контракт меняют оба лида)
- Дата: 2026-12-11
- Машина/автор: naezo (лид)
- Задача: scry-0ow.7 (нативный ack), scry-0ow.5 (Red Phone); сервер — задача artem

## Контекст

§4.10 п.7: «Ответ/отбой → POST /v1/incidents/{id}/ack (нативный HTTP)». Этот запрос отправляется
из IncomingAlarmActivity и AlarmActionReceiver без JS, часто когда приложение убито. В §5.2 и в
`routes.ts` (`incidentAck: auth 'jwt'`) для ack указан JWT. JWT живёт 15 минут (§4.7), а нативный
код не обновляет токен: refresh с ротацией в двух хранилищах (SecureStore JS и
EncryptedSharedPreferences) рассинхронизирует сессию. Поэтому почти каждый ack из спящего
телефона получит 401, и сервер запишет звонок как пропущенный.

## Варианты

1. `incidentAck` принимает installToken, как `POST /v1/devices` («JWT/install» в §5.2). Сервер
   проверяет, что инцидент адресован устройству этого installToken.
2. Нативный refresh JWT: дублирует логику JS, и ротация refresh-токена ломает сессию JS.
3. Оставить JWT: ack почти всегда 401, AC тревоги (ответ/выход) не проходят без открытого приложения.

## Решение

Вариант 1. В `packages/shared/src/api/routes.ts` задать `incidentAck.auth = 'install'`, правка
только после accept artem. Нативный `IncidentAck` уже сейчас шлёт `x-install-token` всегда и
`authorization: Bearer` при наличии JWT, поэтому работает с сервером и до правки, и после неё.

## Последствия

- Контракт: `routes.ts` `incidentAck` переходит с `jwt` на `install`. Сервер проверяет
  принадлежность инцидента устройству.
- Допущение A-38 (расхождение с §5.2).
- Затронутые модули: server (artem), native и mobile (naezo, клиент берёт auth из routes).
