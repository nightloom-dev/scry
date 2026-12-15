// SKR tips on a confirmed Crowd Radar flag (ADR-0011): prepare, then the shared signing path, then txConfirm (the 'tip' purpose comes in the bundle).
import { SkrTipRequest, type XrayTokenResponse } from '@scry/shared';
import type { createApi } from '../../../lib/api/client';

export const TIP_AMOUNTS = SkrTipRequest.shape.amount.options.map((o) => o.value);
export type TipAmount = (typeof TIP_AMOUNTS)[number];

type Radar = NonNullable<XrayTokenResponse['radar']>;

/** Confirmed flags that can be tipped; empty means no buttons (an older server does not send the field). */
export const savingFlags = (r: Pick<Radar, 'savingFlagIds'>) => r.savingFlagIds ?? [];

/** Sign lock id: a separate namespace, like `guard:` and `exit:`. */
export const tipLockId = (flagId: string) => `tip:${flagId}`;

export const prepareTip = (api: ReturnType<typeof createApi>, flagId: string, amount: TipAmount) =>
  api('skrTipPrepare', { body: { flagId, amount } }).then((r) => r.bundle);

/** "Sent, waiting" plus a link for a live lock: not while signing and not when this flag has an outcome (the outcome shows it), as in Trade and Exit. */
export const showHeldLock = (lock: unknown, mine: boolean, sign: { isPending: boolean; data?: unknown }) => !!lock && !(mine && (sign.isPending || !!sign.data));
