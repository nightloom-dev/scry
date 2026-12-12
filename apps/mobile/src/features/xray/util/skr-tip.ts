// Чаевые SKR на подтверждённый флаг Crowd Radar (§9.4–9.5, ADR-0011): prepare -> общий путь подписи -> txConfirm (purpose 'tip' приходит в bundle).
import { SkrTipRequest, type XrayTokenResponse } from '@scry/shared';
import type { createApi } from '../../../lib/api/client';

export const TIP_AMOUNTS = SkrTipRequest.shape.amount.options.map((o) => o.value);
export type TipAmount = (typeof TIP_AMOUNTS)[number];

type Radar = NonNullable<XrayTokenResponse['radar']>;

/** Подтверждённые флаги для чаевых; пусто — кнопок нет (старый сервер не присылает поле). */
export const savingFlags = (r: Pick<Radar, 'savingFlagIds'>) => r.savingFlagIds ?? [];

/** Id замка подписи: отдельное пространство имён, как `guard:`/`exit:`. */
export const tipLockId = (flagId: string) => `tip:${flagId}`;

export const prepareTip = (api: ReturnType<typeof createApi>, flagId: string, amount: TipAmount) =>
  api('skrTipPrepare', { body: { flagId, amount } }).then((r) => r.bundle);

/** Секунды с подтверждения флага (параметр `ago`, ADR-0016); подпись отличает блоки при нескольких флагах. */
export const flagAgeSec = (confirmedAt: string, now: number) => Math.max(0, Math.floor((now - Date.parse(confirmedAt)) / 1000));

/** «Sent, waiting» + ссылка по живому замку: не во время подписи и не при итоге этого флага (его показывает итог), как в Trade/Exit. */
export const showHeldLock = (lock: unknown, mine: boolean, sign: { isPending: boolean; data?: unknown }) => !!lock && !(mine && (sign.isPending || !!sign.data));
