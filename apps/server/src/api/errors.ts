import type { ApiError } from '@scry/shared';
import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';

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
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'unhandled error');
    // 5xx messages are hidden: they may leak internals
    const body = status >= 500
      ? apiError('internal', 'internal error')
      : apiError(err.code?.toLowerCase() ?? 'bad_request', err.message);
    return reply.code(status).send(body);
  });
}
