import type { ApiError } from '@scry/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';

/** The one place that builds the `{ error: { code, message } }` body. */
export const apiError = (code: string, message: string): ApiError => ({ error: { code, message } });

/** Sends `{ error: { code, message } }` with the given HTTP status. */
export const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send(apiError(code, message));

/** Race `p` against a timer; rejects with `err` (default: Error('timeout')) when `ms` pass first. */
export function within<T>(p: Promise<T>, ms: number, err: () => Error = () => new Error('timeout')): Promise<T> {
  let t: NodeJS.Timeout;
  const late = new Promise<never>((_, rej) => { t = setTimeout(() => rej(err()), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

export function installErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send(apiError('not_found', 'route not found')));
  app.setErrorHandler((thrown: unknown, req, reply) => {
    // a handler may throw anything (null, a string, an object with hostile fields): read the fields inside a try and trust only
    // an integer status 400..599, a string code and a string message; anything else is the contract's 500 body
    let status = 500, code: string | undefined, message: string | undefined;
    try {
      const e = thrown as { statusCode?: unknown; code?: unknown; message?: unknown } | null;
      if (e !== null && typeof e === 'object') {
        const s = e.statusCode;
        if (typeof s === 'number' && Number.isInteger(s) && s >= 400 && s <= 599) status = s;
        if (typeof e.code === 'string') code = e.code.toLowerCase();
        if (typeof e.message === 'string' && e.message !== '') message = e.message;
      }
    } catch { status = 500; }
    if (status >= 500) { try { req.log.error(thrown instanceof Error ? { err: thrown } : {}, 'unhandled error'); } catch { /* logging must not fail the answer */ } }
    // 5xx messages are hidden: they may leak internals
    const body = status >= 500 ? apiError('internal', 'internal error') : apiError(code || 'bad_request', message ?? 'bad request');
    return reply.code(status).send(body);
  });
}
