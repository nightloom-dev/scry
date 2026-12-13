# ADR-0025: WebSocket server for `/v1/live`: the `ws` library

- Status: accepted
- Date: 2026-12-13

## Context

The `api` process serves two WebSocket endpoints, `/v1/live?pool=` (live pool data) and `/v1/live/pins`
(pinned tokens), defined as `wsRoutes` in `@scry/shared`. Node 24 has only a WebSocket client, no
server, and Fastify 5 does not serve WebSocket by itself. The server had no library for the server
side.

## Options

1. `@fastify/websocket`, the Fastify plugin. It pulls in `ws`, `duplexify` and several more packages;
   WebSocket routes live inside Fastify.
2. `ws` directly: `WebSocketServer({ noServer: true })` and the `upgrade` event of the Fastify HTTP
   server. `ws` 8 was already in the lockfile (a dependency of `@solana/kit`); the only new download
   is the `@types/ws` types.
3. Our own RFC 6455 implementation. No dependencies, but frames, masking, ping and close would have to
   be written and tested by hand.

## Decision

Option 2. The server only sends short JSON messages and closes connections; a plugin is not worth it for
two paths, and writing the protocol ourselves is risky. Access (`install` token and JWT) is checked
before `handleUpgrade` with the same functions as the HTTP routes; without access the upgrade request
gets a plain HTTP 401. Auth tokens are never passed in the query string.

## Consequences

- `@scry/server` adds `ws` 8.23.2 (prod) and `@types/ws` ^8.18.2 (dev). The worker also uses the `ws`
  client for the CoinGecko WebSocket stream.
- Code: `apps/server/src/live/live.ts`. The contracts `wsRoutes`, `LiveMessage` and `PinMessage` do not
  change.
