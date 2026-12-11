# Журнал

Append-only. Одна строка на событие:
`- <UTC время> [<машина>] <id задачи|—> — что сделано; узнали: ...`
В конце вехи старые записи сворачиваются в сводку вехи (полный текст остаётся в git).

- 2026-12-11T18:22Z [longhaul] — — проект создан из шаблона Longhaul
- 2026-12-11T18:35Z [naezo] — — сверка: коммиты b371f5a…e12ef7f — init bd/longhaul, исходники и PHASE0 от человека; расхождений нет
- 2026-12-11T19:40Z [naezo] — — фаза 0: BRIEF, INDEX, ASSUMPTIONS (A-1…A-25, спайки), ACCEPTANCE (AC-0.1…AC-D4), ARCHITECTURE, OWNERS, docs/modules/*, ADR-0003, MILESTONES; сообщение to:human scry-wisp-oq3; узнали: на машине нет Android SDK (ставлю в ~/Android/Sdk, JDK 21 есть), /dev/kvm есть, main без защиты (private free)
- 2026-12-11T19:16Z [artem] — — старт лида artem: сверка git log (b371f5a…d94231d — фаза 0 и фундамент naezo, расхождений нет); взяты scry-2ez.8 и scry-2ez.14; `@scry/shared` в deps.allow; узнали: на машине стояли rustup без default и docker-образы postgres:16/redis:7, поставлены solana-cli 4.4.2 и anchor-cli 1.2.2; порты 3000/5432/8080 заняты
