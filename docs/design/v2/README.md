# Дизайн v2 — макеты SCRY

Копия артефакта «SCRY key screens v2» (человек, naezo, 2026-12-12). Источник правды по виду экранов (ADR-0021).

- `*.dc.html` — макет: обычный HTML с inline-стилями, точные размеры (ширина экрана 390 px = 390 dp), цвета,
  тексты, иконки SVG и CSS-анимации (`@keyframes` в `<style>` в начале файла).
- `png/*.png` — эталон, отрисован headless Chromium из `*.dc.html` (шрифты Geist).
- `tokens.json` — токены (цвета, типографика, отступы, радиусы). `canvas.json` — раскладка холста.
- Анимации: `k-blink` 1 с — точка живого статуса; `k-scan` — линия сканирования; `c-reveal`/`c-scan` —
  логотип онбординга; `s-sheet`/`s-scrim`/`s-scan` — вход шторки и проявление результата; `r-ring`/`r-t`/`r-v` —
  звонок Red Phone. Всё выключается при reduced motion.

Перерисовать эталоны (нужен Chromium из Playwright):

```bash
B=~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell
$B --no-sandbox --hide-scrollbars --window-size=390,844 --virtual-time-budget=4000 \
  --screenshot=png/Shields.png "file://$PWD/Shields.dc.html"   # размер — w,h из canvas.json
```

## Карта: макет → код → задача (эпик scry-edi)

| Макет | Что | Код | Задача |
| --- | --- | --- | --- |
| Components | общие компоненты | `src/lib/ui`, `src/lib/attribution`, `src/global.css` | scry-edi.1, scry-edi.2 |
| Wordmark, Onboard2, ConnectSigning, ConnectDeclined, Permissions, Judge | онбординг 1–3, Judge mode | `features/onboarding`, `features/wallet/ui` | scry-edi.3 |
| Shields | вкладка «Щиты» | `features/guard/ui` | scry-edi.4 |
| Discover, DiscoverStocks, History | Discover, История | `features/discover/ui`, `features/history/ui` | scry-edi.5 |
| Settings | Настройки | `app/(tabs)/settings.tsx`, `features/settings` | scry-edi.6 |
| SandboxChat, DrillSetup, RugDrill, DrillResult | песочница, учебная тревога | `features/sandbox`, `features/drill` | scry-edi.7 |
| TokenCard | полный X-Ray токена | `features/xray/ui` | scry-edi.8 |
| XRayWallet, XRayTicker, XRayRwa | X-Ray кошелька, тикера, RWA | `features/xray/ui` | scry-edi.9 |
| Incident, Exit, Receipt | инцидент, выход, квитанция | `features/incident/ui`, `features/receipt/ui` | scry-edi.10 |
| SheetOverChat, SheetLoading, SheetOcr, SheetFound, SheetTx, SheetEmpty, SheetNotFound, SheetOffline | шторка: вход, загрузка, распознавание, ошибки | `features/overlay/ui` | scry-edi.11 |
| SheetClean, SheetCaution, SheetTicker, SheetWallet, SheetShiller, SheetRu | карточка вердикта в шторке | `features/overlay/ui`, `features/xray/ui` | scry-edi.12 |
| BuyReview, BuyWarn, BuyBlocked, BuyDone | сделка | `features/trade/ui` | scry-edi.13 |
| ArmGuard, SignStates | взвод защиты, подпись | `features/guard/ui`, `features/wallet/ui` | scry-edi.14 |
| ShareImage | картинка 1080×1350 | `features/xray/ui/share-card.tsx` | scry-edi.15 |
| RedPhoneFull, RedPhoneManual, RedPhoneAnswered, RedPhoneDark | звонок (нативно) | `IncomingAlarmActivity.kt` | scry-edi.16 |
| Notifications (звонок, пропущенный), Bubble, AssistChips, SelectionMenu | нативные поверхности | `scry-native` | scry-edi.17 |
| Notifications (L1 тихое, L2 heads-up с выходом) | пуш без звонка | `scry-native`, контракт пуша | после ADR пуша |
| Widget | виджет щитов (ADR-0023) | `scry-native` `ScryWidgetProvider` | scry-edi.20 |
| Tile | плитка быстрых настроек (ADR-0023) | `scry-native` `ScryTileService` | scry-edi.19 |
| PublicReceipt | веб-страница квитанции `/r/{hash}` | сервер (artem) | artem |
