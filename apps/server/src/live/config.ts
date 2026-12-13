// Limits and intervals of the WebSocket endpoints (SPEC 4.6, 4.3.4). Tests inject smaller values through `LiveOptions`.

/** One REST poll of a pool's trades, shared by all sockets on the pool. */
export const LIVE_POLL_MS = 10_000;
/** Close with 1000 this long after the last text frame of the client (or the connect). */
export const LIVE_IDLE_MS = 10 * 60_000;
/** Protocol ping interval; a socket that did not answer the previous ping is terminated. */
export const LIVE_PING_MS = 30_000;
export const LIVE_MAX_SOCKETS_PER_INSTALL = 3;
// ponytail: P2 is never refused by the governor, so this cap bounds the worst case: 5 pools x 6 calls a minute = 30 credits a minute; raise it once the credit budget allows.
export const LIVE_MAX_POOLS = 5;
/** A socket with more unsent bytes than this is terminated (a client that does not read). */
export const LIVE_MAX_BUFFERED = 1024 * 1024;
export const LIVE_BACKFILL = 20;
export const LIVE_MAX_PER_TICK = 50;
/** Transaction hashes remembered per pool for the dedupe. */
export const LIVE_SEEN_MAX = 500;
/** The insider set of a token is re-read at most this often. */
export const LIVE_INSIDER_REFRESH_MS = 60_000;

/** Redis: zset of pools somebody watches (member = pool, score = expiry in ms); the worker publishes `stats` only for these. */
export const LIVE_WANT_KEY = 'scry:live:want';
export const LIVE_WANT_TTL_MS = 60_000;
export const LIVE_WANT_REFRESH_MS = 20_000;
/** Redis pub/sub channel of one pool: ready JSON of the contract's `stats` message. */
export const livePoolChannel = (pool: string) => `scry:live:pool:${pool}`;

export const PINS_MAX_MINTS = 5;
export const PINS_MAX_SOCKETS_PER_WALLET = 2;
export const PINS_POLL_MS = 5000;
/** A stored X-Ray verdict older than this does not give the bubble a level. */
export const PINS_VERDICT_MAX_AGE_MS = 3_600_000;

export const CLOSE_NORMAL = 1000;
export const CLOSE_GOING_AWAY = 1001;
export const CLOSE_TRY_AGAIN_LATER = 1013;

/** Opens (upgrade requests that passed auth) per minute: per install on `/v1/live`, per wallet on pins. */
export const LIVE_OPENS_PER_MIN = 20;
export const PINS_OPENS_PER_MIN = 30;
/** A pool CoinGecko answered 404 for is refused at upgrade (HTTP 404, no call) for this long. */
export const LIVE_NOT_FOUND_MS = 10 * 60_000;
export const CLOSE_POOL_NOT_FOUND = 4404;
