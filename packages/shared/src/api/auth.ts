// Аутентификация: installToken, SIWS, JWT. SPEC §4.7 (321-326), §5.9.1 (613-619).
import { z } from 'zod';
import { Address, Cluster, IsoTime } from './common';

export const INSTALL_HEADER = 'x-install-token';
export const AUTH_HEADER = 'authorization'; // `Bearer <jwt>`

export const InstallRequest = z.object({ platform: z.literal('android'), appVersion: z.string() });
export const InstallResponse = z.object({ installToken: z.string().min(16) });

export const SiwsChallengeQuery = z.object({ cluster: Cluster });
/** SolanaSignInInput (Wallet Standard / SIWS), передаётся в `signIn(payload)` без изменений. */
export const SiwsInput = z.object({
  domain: z.string(),
  address: Address.optional(),
  statement: z.string().optional(),
  uri: z.string().optional(),
  version: z.literal('1'),
  chainId: z.enum(['solana:mainnet', 'solana:devnet']),
  nonce: z.string().min(8),
  issuedAt: IsoTime,
  expirationTime: IsoTime.optional(),
  resources: z.array(z.string()).optional(),
});
/** Результат signIn: байты в base64. */
export const SiwsOutput = z.object({
  account: z.object({ address: Address, publicKey: z.string() }),
  signature: z.string(),
  signedMessage: z.string(),
});
export const SiwsVerifyRequest = z.object({ input: SiwsInput, output: SiwsOutput });
export const Session = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresAt: IsoTime,
  user: z.object({ address: Address, sgtMints: z.array(Address) }),
});
export const RefreshRequest = z.object({ refreshToken: z.string() });

export type SiwsInput = z.infer<typeof SiwsInput>;
export type Session = z.infer<typeof Session>;
