// Registers the deep token, ticker, wallet and RWA routes (the fast token route is `xrayRoutes` in token.ts).
import { routes } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { CgClient } from '../cg/client.js';
import { xrayDeepRoutes, type MintAccount } from './deep.js';
import type { DexIds } from './rules.config.js';
import type { CrowdOpts } from './token.js';
import type { RwaStore } from './rwa.store.js';
import { xrayRwaRoutes } from './rwa.js';
import { xrayTickerRoutes } from './ticker.js';
import { xrayWalletRoutes } from './wallet.js';

export type XrayMoreOpts = CrowdOpts & {
  cg?: CgClient; dexIds?: DexIds; rwa?: RwaStore; mintAccount?: MintAccount; now?: () => number;
  deepBudgetMs?: number; budgetMs?: number;
  /** Preheaders by auth kind, as `auth.guard` from createAuth (all deny when auth is not configured). */
  /** Wraps the deep route's guard (its own, tighter per-install cap on top of `guard`'s). */
  deepLimit?: (g: preHandlerAsyncHookHandler) => preHandlerAsyncHookHandler;
  guard: (kind: (typeof routes)[keyof typeof routes]['auth']) => preHandlerAsyncHookHandler;
};

export async function xrayMoreRoutes(app: FastifyInstance, o: XrayMoreOpts) {
  const a = (k: keyof typeof routes) => o.guard(routes[k].auth);
  await app.register(xrayDeepRoutes, { cg: o.cg, dexIds: o.dexIds, rwa: o.rwa, mintAccount: o.mintAccount, now: o.now, deepBudgetMs: o.deepBudgetMs, db: o.db, radar: o.radar, views: o.views, wallet: o.wallet, auth: (o.deepLimit ?? ((g) => g))(a('xrayTokenDeep')) });
  await app.register(xrayTickerRoutes, { cg: o.cg, db: o.db, now: o.now, budgetMs: o.budgetMs, auth: a('xrayTicker') });
  await app.register(xrayWalletRoutes, { cg: o.cg, db: o.db, now: o.now, budgetMs: o.budgetMs, auth: a('xrayWallet') });
  await app.register(xrayRwaRoutes, { cg: o.cg, rwa: o.rwa, wallet: o.wallet, now: o.now, budgetMs: o.budgetMs, auth: a('xrayRwa') });
}
