# server: pushes, NoticePush

## Push without a ring: `NoticePush` (scry-9t0.49, ADR-0022)
- `AlarmPush` is sent only for a ring (`call`, `call_autoexit`, `PUSH_ACTIONS` in `detector/detector.ts`). The actions `silent` and `headsup` send `NoticePush` through `raiseNotice` (`incidents/notifier.ts`) to the same devices as the ring (`pushTo`).
- When: the first time for an incident, when the level rises (1 -> 2), or when the main reason changes at the same level. No push for further ticks at the same level and reason, or when the level drops.
- The "last sent" state is `incidents.signals.notice = {level, reason}`. The check and the write are one `UPDATE` (two detector passes will not both send); there is no migration.
- Order relative to the ring: after the first ring (`ring_count > 0`), an execution or the closing of the incident, the notice is no longer sent. The ring itself is unaffected, and the app removes the notice itself.
- Fields: `level` ('1'/'2'; for `pin`, L3 is capped to 2), `style` (`quiet` for `silent`, `headsup` for `headsup`), `incidentId`, `mint`, `symbol`, `logoUrl?`, `reason` (a string, as for the ring), `detail?` (`noticeDetail` in `detector/texts.ts`: the signal numbers plus the Guard mode; without numbers the field is absent; "Data: CoinGecko" is added by the client), `exit`, `cluster`, `drill`.
- `exit='1'` only for `headsup` and only if the watch is not `pin` (a `pin` has no position that a manual exit would sell); for `quiet` it is always '0' (the button in the mockup exists only for heads-up).
- An FCM failure is logged and does not break the detector pass (as for the ring, `pushTo`); dead tokens are handled in the same place.
- Texts: `reason`, `detail` and `tts` are English; the device `locale` sent to `POST /v1/devices` is stored but not used yet.
