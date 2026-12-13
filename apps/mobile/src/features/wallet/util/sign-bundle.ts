// Общая логика подписи bundle сервера (Trade, Escape Hatch): батчи, пары подпись/транзакция, итог подписи.
import type { TxBundle, TxConfirmResponse } from '@scry/shared';
import type { WalletPath } from './wallet-path';
import { isClientError, isSessionExpired } from '../../../lib/api/client';
import { isStatusUnknownFor } from './wallet-error';

/** Разбить на батчи не больше `max` (§4.7: max_transactions_per_request). */
export function planBatches<T>(items: T[], max: number): T[][] {
  const n = Math.max(1, Math.floor(max));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/**
 * Батчи по порядку: ошибка или ответ не по размеру батча (пустой/короткий без ошибки) останавливает цикл —
 * иначе подписи следующих батчей встанут на чужие индексы. Ни один батч не отправляется дважды.
 */
export async function sendBatches<T>(batches: T[][], sendOne: (batch: T[]) => Promise<string[]>): Promise<{ sigs: string[]; error?: unknown }> {
  const sigs: string[] = [];
  for (const b of batches) {
    let got: string[];
    try {
      got = await sendOne(b);
    } catch (e) {
      return { sigs, error: e ?? new Error('wallet error') };
    }
    if (got.length > b.length) throw new Error('too many signatures');
    sigs.push(...got);
    if (got.length !== b.length) break;
  }
  return { sigs };
}

/** Для txConfirm: подписи — префикс bundle по индексу (меньше транзакций — частичный успех). */
export function pairSignatures(bundle: TxBundle, sigs: string[]) {
  if (sigs.length > bundle.transactions.length) throw new Error('too many signatures');
  return sigs.map((signature, i) => ({ purpose: bundle.transactions[i].purpose, refId: bundle.transactions[i].refId, signature }));
}

/** 'unconfirmed' — сервер отверг txConfirm (4xx/401): подпись ему не известна, guard не отслеживается; нужен ручной повтор. */
export type Confirm = 'confirmed' | 'failed' | 'unknown' | 'unconfirmed';
/** Исполнение покупки из txConfirm (ADR-0024): получено и цена исполнения. */
export type Fill = NonNullable<ReturnType<typeof TxConfirmResponse.parse>['fill']>;
export type Outcome = { unknown: boolean; partial: boolean; confirms: Confirm[]; fill?: Fill };

/** Отказ txConfirm: 4xx/401 -> 'unconfirmed'; сеть, таймаут, 5xx, неясный ответ -> 'unknown' (pending). */
export function confirmFailure(e: unknown): Confirm {
  return isClientError(e) ? 'unconfirmed' : 'unknown';
}

export type ConfirmFn = (p: ReturnType<typeof pairSignatures>[number]) => Promise<Pick<ReturnType<typeof TxConfirmResponse.parse>, 'status' | 'fill'>>;

/** Подхватывает `fill` подтверждённой покупки из ответов txConfirm; get() — последний пришедший. */
export function trackFill(confirm: ConfirmFn) {
  let fill: Fill | undefined;
  const fn: ConfirmFn = async (p) => {
    const r = await confirm(p);
    if (p.purpose === 'buy' && r.status === 'confirmed' && r.fill) fill = r.fill;
    return r;
  };
  return { fn, get: () => fill };
}

async function confirmOne(confirm: ConfirmFn, p: Parameters<ConfirmFn>[0]): Promise<Confirm> {
  try {
    const { status } = await confirm(p);
    return status === 'confirmed' || status === 'failed' ? status : 'unknown';
  } catch (e) {
    return confirmFailure(e);
  }
}

/** txConfirm только для известных подписей (префикс bundle); без подписей — без вызовов. Сбой/неясный ответ = 'unknown', не 'failed'. */
export async function confirmKnown(bundle: TxBundle, sigs: string[], confirm: ConfirmFn): Promise<Confirm[]> {
  return Promise.all(pairSignatures(bundle, sigs).map((p) => confirmOne(confirm, p)));
}

/** Ручной повтор: только txConfirm по уже известным подписям и только для нефинальных; транзакцию не отправляет. */
export async function retryConfirm<R extends Outcome & { signatures: string[] }>(bundle: TxBundle, prev: R, confirm: ConfirmFn): Promise<R> {
  // Финальные confirmed/failed не перезапрашиваем: идемпотентность txConfirm в контракте не описана.
  const pairs = pairSignatures(bundle, prev.signatures);
  const tr = trackFill(confirm);
  const confirms = await Promise.all(prev.confirms.map((c, i) => (c === 'confirmed' || c === 'failed' ? c : confirmOne(tr.fn, pairs[i]))));
  return { ...prev, confirms, fill: tr.get() ?? prev.fill };
}

/** Побочный колбэк (сохранение memo, инвалидация) не должен превращать подтверждённую подпись в ошибку. */
export function notifySafe<R>(cb: ((res: R) => void) | undefined, res: R): void {
  try {
    cb?.(res);
  } catch {
    /* итог подписи важнее побочного сохранения */
  }
}

/** Повтор + уведомление в одном месте: вызывается из mutationFn, а не из колбэка mutate — тот теряется при размонтировании (memoSignature пропала бы). */
export async function retryAndNotify<R extends Outcome & { signatures: string[] }>(bundle: TxBundle, prev: R, confirm: ConfirmFn, onRetried?: (res: R) => void): Promise<R> {
  const res = await retryConfirm(bundle, prev, confirm);
  notifySafe(onRetried, res);
  return res;
}

/** Обёртка confirm: session_expired (refresh отвергнут) -> onExpired, ошибка пробрасывается дальше (итог 'unconfirmed'). */
export const watchSession = (confirm: ConfirmFn, onExpired: () => void): ConfirmFn => async (p) => {
  try {
    return await confirm(p);
  } catch (e) {
    if (isSessionExpired(e)) onExpired();
    throw e;
  }
};

/** Нужна кнопка «Retry confirmation»: известного провала нет, часть подписей не принята сервером. */
export const needsRetry = (r: Outcome) => !r.confirms.includes('failed') && r.confirms.includes('unconfirmed');

/**
 * Итог после signAndSend: `error` — что бросил кошелёк (undefined = без ошибки), `sigs` — полученные подписи.
 * «Статус неизвестен» не прячет известные подписи: подтверждаем префикс. Отказ без подписей — бросаем. Повторов нет.
 */
export async function settleSign(path: WalletPath, bundle: TxBundle, sigs: string[], error: unknown, confirm: ConfirmFn) {
  // MWA без ошибки, но подписей меньше, чем транзакций: кошелёк ответил неполно — неизвестный исход (A-63), Buy не разблокируем.
  const unknown = error !== undefined ? isStatusUnknownFor(path, error) : path === 'mwa' && sigs.length < bundle.transactions.length;
  if (error !== undefined && !unknown && !sigs.length) throw error;
  const tr = trackFill(confirm);
  const confirms = await confirmKnown(bundle, sigs, tr.fn);
  return {
    signatures: sigs,
    confirms,
    fill: tr.get(),
    partial: !unknown && sigs.length < bundle.transactions.length,
    unknown,
    walletError: error !== undefined && !unknown ? error : undefined,
  };
}

/** Итог подписи -> ключ строки `<prefix>.partial|pending|failed|done` (Trade: `trade`, Escape Hatch: `guard`). */
export function outcomeKey(r: Outcome, prefix: string) {
  if (r.confirms.includes('failed')) return `${prefix}.failed`; // известный провал важнее неизвестного
  if (r.confirms.includes('unconfirmed')) return 'sign.unconfirmed';
  if (r.unknown) return `${prefix}.pending`;
  if (r.partial) return `${prefix}.partial`;
  return `${prefix}.${r.confirms.includes('unknown') ? 'pending' : 'done'}`;
}

/** Итог «отправлено, статус неизвестен»: кошелёк не подтвердил отправку или сервер не подтвердил подпись. Решает по данным, не по тексту. */
export const isPendingOutcome = (r: Outcome) => r.unknown || r.confirms.some((c) => c === 'unknown' || c === 'unconfirmed');

/** Можно ли сбросить итог при смене ввода: пока статус неясен — нет (иначе Buy разблокируется = двойная покупка, A-60). */
export const canResetOutcome = (r?: Outcome) => !r || !isPendingOutcome(r);
