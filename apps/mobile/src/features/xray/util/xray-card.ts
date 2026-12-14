// Чистая логика карточки X-Ray (§4.6, §11.5): группировка фактов, выбор вердикта quick/deep, Level -> цвет/иконка/текст.
import type { Fact, Verdict } from '@scry/shared';

/** Порядок групп — «Кто на другой стороне», §4.6 п.2. */
export const GROUP_ORDER: Fact['group'][] = ['creator', 'liquidity', 'smart_money', 'crowd', 'flow', 'context', 'community'];
const SEVERITY_RANK: Record<Fact['severity'], number> = { critical: 0, warn: 1, info: 2, positive: 3 };

export type FactGroupView = { group: Fact['group']; titleKey: string; facts: Fact[] };

/** Непустые группы в порядке GROUP_ORDER; внутри — от худшей серьёзности к лучшей (стабильно). */
export function groupFacts(facts: Fact[]): FactGroupView[] {
  return GROUP_ORDER.flatMap((group) => {
    const own = facts.filter((f) => f.group === group).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
    return own.length ? [{ group, titleKey: `xray.group.${group}`, facts: own }] : [];
  });
}

/** Глубокий вердикт заменяет быстрый целиком и помечается «уточнено»; пока его нет — быстрый. */
export function pickVerdict(quick?: Verdict, deep?: Verdict): { verdict: Verdict | undefined; refined: boolean } {
  return deep ? { verdict: deep, refined: true } : { verdict: quick, refined: false };
}

/** Через сколько мс перезапросить deep, пока verdict.partial (сервер дотягивает top_traders в фоне). */
export const DEEP_REFETCH_MS = 8000;
/** Максимум перезапросов после первого ответа. */
export const DEEP_REFETCH_MAX = 2;

type DeepState = { data?: { verdict: { partial: boolean } }; dataUpdateCount: number; errorUpdateCount: number };

/** Опрос deep продолжается: ответ partial, а попыток (успешных и упавших) не больше 1 + 2. */
export const deepPolling = (s: DeepState) => !!s.data?.verdict.partial && s.dataUpdateCount + s.errorUpdateCount <= DEEP_REFETCH_MAX;

/** `refetchInterval` deep-запроса: partial → ещё раз через ~8 с, не больше 2 раз; полный ответ — стоп; сбои считаются. */
export const deepRefetchInterval = (q: { state: DeepState }): number | false => (deepPolling(q.state) ? DEEP_REFETCH_MS : false);

/**
 * «Уточняем» в карточке: deep грузится, идёт запрос или опрос partial ещё не кончился.
 * isFetching читается всегда: useQuery перерисовывает только по прочитанным полям, а конец опроса
 * после сбоя или одинакового partial не меняет ни data, ни isPending.
 */
export function deepRefining(r: { isPending: boolean; isFetching: boolean }, s: DeepState | undefined): boolean {
  const { isPending, isFetching } = r;
  return isPending || isFetching || (!!s && deepPolling(s));
}

export type ScoreNote = 'xray.refining' | 'xray.partial' | 'xray.partial_done' | 'updated' | null;

/** Token X-Ray loads a fast verdict, then a deep one. Wallet and RWA cards have a single verdict and pass no phase. */
export type XrayPhase = { refined: boolean; refining: boolean };

/** No deep verdict yet and one is on its way: the fast verdict is provisional whatever its `partial` says. */
export const isProvisional = (phase?: XrayPhase) => !!phase && phase.refining && !phase.refined;

/**
 * Note next to the verdict badge. The server may send a fast CLEAN 100 as partial:false, so a fast verdict
 * (provisional, or deep failed) is never shown without a note; a real deep verdict keeps its own state.
 */
export function scoreNote(v: { partial?: boolean; dataAsOf?: string }, phase?: XrayPhase): ScoreNote {
  if (!phase) return v.partial ? 'xray.partial_done' : null;
  if (!phase.refined) return phase.refining ? 'xray.refining' : 'xray.partial_done';
  if (v.partial) return phase.refining ? 'xray.partial' : 'xray.partial_done';
  return v.dataAsOf ? 'updated' : null;
}

/**
 * «Главные» факты для share-карточки (§4.11): по серьёзности critical > warn > info > positive;
 * при равенстве — порядок, в котором их отдал сервер (стабильная сортировка). Дубли по rule отбрасываются.
 */
export function topFacts(facts: Fact[], n = 3): Fact[] {
  const seen = new Set<string>();
  return facts
    .filter((f) => !seen.has(f.rule) && !!seen.add(f.rule))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, n);
}
