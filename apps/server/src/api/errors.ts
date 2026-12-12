import type { ApiError } from '@scry/shared';
import type { FastifyError, FastifyInstance } from 'fastify';

export function installErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'route not found' } } satisfies ApiError));
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'unhandled error');
    // 5xx messages are hidden: they may leak internals
    const body: ApiError = {
      error: status >= 500
        ? { code: 'internal', message: 'internal error' }
        : { code: err.code?.toLowerCase() ?? 'bad_request', message: err.message },
    };
    return reply.code(status).send(body);
  });
}
