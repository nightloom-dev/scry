// Извлечение сущностей на устройстве (SPEC §4.4). Грамматика общая с Kotlin; паритет — через
// test-vectors/entities.json. Текст переписки на сервер не уходит: наружу только EntityInput.
import type { EntityInput } from './api/index';

export type ExtractedEntity = { start: number; end: number } & (
  | { kind: 'address'; value: string; ocrVariants?: string[] }
  | { kind: 'truncated'; prefix: string; suffix: string }
  | { kind: 'ticker'; symbol: string; dollar: boolean }
  | { kind: 'link'; url: string }
  // Только подсказка для Post-Time Alignment; в EntityInput его нет.
  | { kind: 'post_time'; value: string }
);

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58_RE = '[1-9A-HJ-NP-Za-km-z]';
const NO_ALNUM_BEFORE = '(?<![A-Za-z0-9])';
const NO_ALNUM_AFTER = '(?![A-Za-z0-9])';

/** Base58 → ровно 32 байта (ведущие «1» = нулевые байты). */
export function isBase58Pubkey(s: string): boolean {
  if (s.length < 32 || s.length > 44) return false;
  const bytes: number[] = []; // little-endian
  for (const ch of s) {
    let carry = B58.indexOf(ch);
    if (carry < 0) return false;
    for (let i = 0; i < bytes.length; i++) {
      carry += (bytes[i] as number) * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  return zeros + bytes.length === 32;
}

const CONFUSABLE: Record<string, string> = { '0': 'oD', O: 'oDQ', I: '1iLj', l: '1iL' };
const MAX_VARIANTS = 64;
const MAX_SUBST = 3;

/**
 * Варианты строки 32–44 символов, не прошедшей base58→32 байта (§4.4): замены по таблице
 * путаниц, ≤3 замены, ≤64 валидных варианта. Порядок: меньше замен раньше, затем по позиции
 * и порядку символов в таблице. Валидная строка или не-кандидат → [].
 */
export function ocrVariants(s: string): string[] {
  if (s.length < 32 || s.length > 44 || isBase58Pubkey(s)) return [];
  const pos = [...s].flatMap((c, i) => (CONFUSABLE[c] ? [i] : []));
  const out: string[] = [];
  let level: { from: number; cur: string[] }[] = [{ from: 0, cur: [...s] }];
  for (let n = 0; n < MAX_SUBST && out.length < MAX_VARIANTS; n++) {
    const next: typeof level = [];
    for (const { from, cur } of level)
      for (let k = from; k < pos.length; k++) {
        const i = pos[k] as number;
        for (const r of CONFUSABLE[s[i] as string] as string) {
          const c = cur.slice();
          c[i] = r;
          next.push({ from: k + 1, cur: c });
        }
      }
    for (const { cur } of next) {
      const v = cur.join('');
      if (out.length < MAX_VARIANTS && isBase58Pubkey(v)) out.push(v);
    }
    level = next;
  }
  return out;
}

const HOSTS =
  'geckoterminal\\.com|coingecko\\.com|dexscreener\\.com|birdeye\\.so|solscan\\.io|explorer\\.solana\\.com|pump\\.fun|meteora\\.ag|raydium\\.io|jup\\.ag|dial\\.to';
// 1 — solana:/solana-action:; 2 — схема; 3 — хост; 4 — путь/запрос.
const LINK_RE = new RegExp(
  `(solana(?:-action)?:[^\\s]+)|(?<![\\w@.-])(https?://)?((?:[a-z0-9-]+\\.)*(?:${HOSTS}))(?![\\w-])([/?#][^\\s]*)?`,
  'gi',
);
const TRAIL = /[.,;:!?)\]}'"»…]+$/;
const TRUNC_RE = new RegExp(
  `${NO_ALNUM_BEFORE}(${B58_RE}{3,8})(…|\\.{2,3}|\\*{2,})(${B58_RE}{3,8})${NO_ALNUM_AFTER}`,
  'g',
);
const CAND_RE = new RegExp(`${NO_ALNUM_BEFORE}[A-Za-z0-9]{32,44}${NO_ALNUM_AFTER}`, 'g');
const TICKER_RE = /(?<![\w$])\$([A-Za-z][A-Za-z0-9]{1,14})(?![A-Za-z0-9_])/g;
const TIME_RES = [
  /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g,
  /(?<![\p{L}\p{N}])\d+\s?(?:m|min|h|hr|d)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:вчера|yesterday)(?![\p{L}\p{N}])/giu,
];

const blank = (s: string, a: number, b: number) => s.slice(0, a) + ' '.repeat(b - a) + s.slice(b);

/** Тикер из ссылки (A-25): coingecko /coins/<slug>, query symbol=/ticker=. */
function linkTickerHints(url: string): string[] {
  const hints: string[] = [];
  const slug = /\/coins\/([A-Za-z0-9]+)(?=[/?#]|$)/.exec(url)?.[1];
  if (slug && /coingecko\.com/i.test(url)) hints.push(slug);
  for (const m of url.matchAll(/[?&](?:symbol|ticker)=([A-Za-z][A-Za-z0-9]{1,14})(?![A-Za-z0-9])/gi))
    hints.push(m[1] as string);
  return hints;
}

export function extractEntities(text: string): ExtractedEntity[] {
  const out: ExtractedEntity[] = [];
  let rest = text; // потреблённые фрагменты затираются пробелами, позиции сохраняются
  const hints = new Set<string>();

  for (const m of text.matchAll(LINK_RE)) {
    const raw = m[0].replace(TRAIL, '');
    // Без схемы ссылка считается только с путём: голое «pump.fun» в тексте — не ссылка.
    if (!m[1] && !m[2] && raw.length <= (m[3] as string).length) continue;
    const url = m[1] || m[2] ? raw : `https://${raw}`;
    out.push({ kind: 'link', url, start: m.index, end: m.index + raw.length });
    for (const h of linkTickerHints(url)) hints.add(h.toLowerCase());
    rest = blank(rest, m.index, m.index + raw.length);
  }

  for (const m of rest.matchAll(CAND_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (isBase58Pubkey(m[0])) out.push({ kind: 'address', value: m[0], start, end });
    else if (/\d/.test(m[0])) {
      // OCR-кандидат: ≥1 цифра отсекает длинные слова (ASSUMPTIONS A-25a).
      const v = ocrVariants(m[0]);
      if (v.length) out.push({ kind: 'address', value: m[0], ocrVariants: v, start, end });
    } else continue;
    rest = blank(rest, start, end);
  }

  for (const m of rest.matchAll(TRUNC_RE)) {
    // Проза вроде «wait...what» отсекается: нужна цифра или заглавная буква.
    if (!/[0-9A-Z]/.test((m[1] as string) + (m[3] as string))) continue;
    const end = m.index + m[0].length;
    out.push({ kind: 'truncated', prefix: m[1] as string, suffix: m[3] as string, start: m.index, end });
    rest = blank(rest, m.index, end);
  }

  const seen = new Set<string>();
  for (const m of rest.matchAll(TICKER_RE)) {
    const symbol = m[1] as string;
    if (seen.has(symbol.toLowerCase())) continue;
    seen.add(symbol.toLowerCase());
    const end = m.index + m[0].length;
    out.push({ kind: 'ticker', symbol, dollar: true, start: m.index, end });
    rest = blank(rest, m.index, end);
  }
  // Без «$» — только слово, совпадающее с тикером из ссылки в том же тексте (A-25).
  for (const h of hints) {
    if (seen.has(h)) continue;
    const m = new RegExp(`(?<![A-Za-z0-9_$])${h}(?![A-Za-z0-9_])`, 'i').exec(rest);
    if (m) {
      seen.add(h);
      out.push({ kind: 'ticker', symbol: m[0], dollar: false, start: m.index, end: m.index + m[0].length });
    }
  }

  rest = rest.replace(/\$\d[\w.,]*/g, (m) => ' '.repeat(m.length)); // суммы «$5m» — не время
  for (const re of TIME_RES)
    for (const m of rest.matchAll(re))
      out.push({ kind: 'post_time', value: m[0], start: m.index, end: m.index + m[0].length });

  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Сущности → провод. Время не уходит; OCR-кандидат: value = первый вариант, остальные — ocrVariants. */
export function toEntityInputs(entities: ExtractedEntity[]): EntityInput[] {
  const res: EntityInput[] = [];
  for (const e of entities) {
    if (e.kind === 'address') {
      const [first, ...more] = e.ocrVariants ?? [e.value];
      res.push({ kind: 'address', value: first as string, ...(more.length ? { ocrVariants: more } : {}) });
    } else if (e.kind === 'truncated') res.push({ kind: 'truncated', prefix: e.prefix, suffix: e.suffix });
    else if (e.kind === 'ticker') res.push({ kind: 'ticker', symbol: e.symbol });
    else if (e.kind === 'link') res.push({ kind: 'link', url: e.url });
  }
  return res;
}
