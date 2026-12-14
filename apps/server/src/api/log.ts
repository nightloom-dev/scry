import { routes } from '@scry/shared';

// What the API writes to its log about a request or an error. Wallet addresses belong only in the audit tables (SPEC 5.9.2),
// so nothing here may carry a wallet, a guard address, a query string or the parameters of a failed query.

/** Route patterns whose path parameter is a wallet or a guard address (a guard PDA is tied to its owner wallet): the log gets the pattern, never the concrete path. */
const WALLET_PATHS = new Set<string>([routes.xrayWallet.path, routes.guardUpdatePrepare.path, routes.guardCancelPrepare.path]);
export const UNMATCHED_PATH = '(no route)';

/**
 * The Fastify default request line with two changes. Written: method, path, accept-version, host, remote address and port.
 * Not written: the query string; for the routes in `WALLET_PATHS` the concrete path (the route pattern instead); for a request
 * that matched no route the path (a fixed placeholder). Other concrete paths (token mints, incident ids) are written as they are.
 * Headers other than accept-version and the body are never written. The remote address is the client's IP, not a wallet.
 */
export const logRequest = (req: { method?: string; url?: string; routeOptions?: { url?: string }; headers?: Record<string, unknown>; host?: string; ip?: string; socket?: { remotePort?: number } }) => {
  const pattern = req.routeOptions?.url;
  const url = !pattern ? UNMATCHED_PATH : WALLET_PATHS.has(pattern) ? pattern : req.url?.split('?')[0];
  return { method: req.method, url, version: req.headers?.['accept-version'], host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort };
};

/** The `name` of a caught value for a log field (never its message): undefined when the value has none. */
export const errName = (e: unknown): string | undefined => (e as { name?: string } | null | undefined)?.name;

type Dict = Record<string, unknown>;
/** Own properties that only database, Redis and HTTP-client errors carry: query text, bound parameters, command arguments. */
const SENSITIVE_KEYS = ['params', 'query', 'sql', 'command', 'args', 'previousErrors', 'detail', 'severity', 'routine', 'where'];
const DRIVER_NAMES = /^(PostgresError|DrizzleQueryError|DrizzleError|ReplyError|AbortError|MaxRetriesPerRequestError|ParserError)$/;
const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

const typeName = (d: Dict) => { const n = String(d.name ?? 'Error'); return n === 'Error' ? String((d.constructor as { name?: string } | undefined)?.name ?? n) : n; };
const asDict = (e: unknown): Dict | undefined => (e && typeof e === 'object' ? (e as Dict) : undefined);
const nested = (e: Dict): unknown[] => [e.cause, ...(Array.isArray(e.previousErrors) ? e.previousErrors : []), ...(Array.isArray(e.errors) ? e.errors : [])].filter((x) => x != null);

/** Walks `cause`, `previousErrors` and `errors`; true when any error in the tree has the shape of a driver error. */
function isUnsafe(e: unknown, seen = new Set<unknown>()): boolean {
  const d = asDict(e);
  if (!d) return false;
  if (seen.has(d)) return true; // a cycle is not worth following
  seen.add(d);
  if (SENSITIVE_KEYS.some((k) => k in d) || DRIVER_NAMES.test(typeName(d))) return true;
  return nested(d).some((n) => isUnsafe(n, seen));
}

/** First short code found on the error or below it (SQLSTATE, Redis error code): the only driver text that is logged. */
function codeOf(e: unknown, depth = 0): string | undefined {
  const d = asDict(e);
  if (!d || depth > 8) return undefined;
  if (typeof d.code === 'string' && CODE.test(d.code)) return d.code;
  for (const n of nested(d)) { const c = codeOf(n, depth + 1); if (c) return c; }
  return undefined;
}

/**
 * The logger's `err` serializer. A safe error (no driver shape anywhere in its cause tree) is written as type, message, stack, and
 * code and statusCode when present, so a plain `Error('boom')` still logs fully. A driver-shaped error (it carries `params`, `query`,
 * `sql`, command arguments, `previousErrors`, driver `detail`, or has a driver class name, here or in any `cause`) is written as
 * type, a fixed message and the driver code only: the message of a driver error can quote values and the stack repeats the message.
 * Fastify's reply-sent-twice error carries the request URL in its message, so it gets the same treatment.
 */
export function logErr(err: unknown): Dict {
  const d = asDict(err);
  if (!d) return { type: typeof err, message: 'non-error thrown' };
  const type = typeName(d);
  const code = codeOf(d);
  if (isUnsafe(d) || d.code === 'FST_ERR_REP_ALREADY_SENT') return { type, message: 'error details withheld from the log', ...(code && { code }) };
  return { type, message: String(d.message ?? ''), stack: d.stack, ...(code && { code }), ...(typeof d.statusCode === 'number' && { statusCode: d.statusCode }) };
}

const SENT_TWICE = 'Reply was already sent, did you forget to "return reply"? (route omitted from the log)';
/**
 * pino hooks: Fastify's reply-sent-twice warning has the full URL (query included) in its text. It comes in two shapes: an `err`
 * object with no message (pino then takes the error's message as the line's `msg`) and a plain string. Both get a fixed text.
 */
export const logHooks = {
  logMethod(this: unknown, args: unknown[], method: (...a: unknown[]) => void) {
    const first = args[0];
    if (typeof first === 'string' && first.startsWith('Reply was already sent')) args[0] = SENT_TWICE;
    else if (first && typeof first === 'object' && (first as { err?: { code?: unknown } }).err?.code === 'FST_ERR_REP_ALREADY_SENT') args[1] = SENT_TWICE;
    return method.apply(this, args);
  },
};
