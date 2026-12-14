import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { address, AccountRole, createKeyPairSignerFromPrivateKeyBytes, getAddressEncoder } from '@solana/kit';
import { afterAll, describe, expect, it } from 'vitest';
import { configIx, DEVNET_GENESIS, parseArgs, run, type Io, type Port } from '../../scripts/guard-admin.js';
import { WSOL } from '../dex/damm-v2.js';
import { rnd, idl, PROGRAM } from '../keeper/testkit.js';
import { configPda } from './ix.js';

const enc = getAddressEncoder();
const dir = mkdtempSync(join(tmpdir(), 'guard-admin-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A throwaway key that exists only in memory and in a temp file of this test. */
async function throwawayKey(truncate = false) {
  const seed = randomBytes(32);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(seed));
  const bytes = [...seed, ...enc.encode(signer.address)];
  const file = join(dir, `k${randomBytes(4).toString('hex')}.json`);
  writeFileSync(file, JSON.stringify(truncate ? bytes.slice(0, 63) : bytes));
  return { file, signer, secrets: [JSON.stringify(bytes), bytes.join(','), Buffer.from(seed).toString('hex'), Buffer.from(seed).toString('base64')] };
}

const KEEPER = rnd(), TREASURY = rnd();
const never = (): never => { throw new Error('unexpected rpc call'); };
function fakePort(o: Partial<Port> = {}): Port & { sent: string[]; calls: string[] } {
  const calls: string[] = [], sent: string[] = [];
  const wrap = <T extends (...a: never[]) => unknown>(n: string, f: T) => ((...a: never[]) => { calls.push(n); return f(...a); }) as T;
  return {
    calls, sent,
    genesis: wrap('genesis', async () => DEVNET_GENESIS),
    blockhash: wrap('blockhash', async () => ({ blockhash: '11111111111111111111111111111111' as never, lastValidBlockHeight: 1n })),
    account: wrap('account', async () => null),
    simulate: wrap('simulate', async () => ({ err: null, logs: [] })),
    send: wrap('send', async (w: string) => { sent.push(w); }),
    confirmed: wrap('confirmed', async () => ({ err: null })),
    ...o,
  };
}
const io = (port: Port) => { const out: string[] = []; const i: Io = { out: (s) => out.push(s), port: () => port, sleep: async () => {} }; return { i, out }; };
const noPort = (): Io & { out2: string[] } => { const out2: string[] = []; return { out: (s) => out2.push(s), port: never, sleep: async () => {}, out2 }; };

describe('guard-admin', () => {
  it('init_config: discriminator, argument layout and account list match the program', async () => {
    const admin = rnd();
    const a = parseArgs(['init-config', 'x.json', '--keeper', KEEPER, '--treasury', TREASURY, '--fee-bps', '50']);
    const ix = await configIx(idl, PROGRAM, a, admin);
    const want = [23, 235, 115, 232, 168, 96, 1, 231, ...enc.encode(KEEPER), ...enc.encode(KEEPER), 0, ...enc.encode(WSOL), ...enc.encode(WSOL), 50, 0, ...enc.encode(TREASURY)];
    expect([...ix.data!]).toEqual(want);
    const programData = ix.accounts![3]!.address;
    expect(ix.accounts).toEqual([
      { address: admin, role: AccountRole.WRITABLE_SIGNER },
      { address: await configPda(PROGRAM), role: AccountRole.WRITABLE },
      { address: PROGRAM, role: AccountRole.READONLY },
      { address: programData, role: AccountRole.READONLY },
      { address: address('11111111111111111111111111111111'), role: AccountRole.READONLY },
    ]);
    expect(ix.programAddress).toBe(PROGRAM);
  });

  it('set_config: its own discriminator and the shorter account list', async () => {
    const ix = await configIx(idl, PROGRAM, parseArgs(['set-config', 'x.json', '--keeper', KEEPER, '--keeper', rnd(), '--treasury', TREASURY]), rnd());
    expect([...ix.data!.slice(0, 8)]).toEqual(idl.instructions.find((i) => i.name === 'set_config')!.discriminator);
    expect(ix.data!.length).toBe(8 + 64 + 1 + 64 + 2 + 32);
    expect(ix.accounts!.length).toBe(2);
  });

  it('a fee above 100 bps is refused before any network call', async () => {
    const t = noPort();
    expect(await run(['init-config', 'x.json', '--keeper', KEEPER, '--treasury', TREASURY, '--fee-bps', '101'], t)).toBe(1);
    expect(t.out2.join()).toMatch(/above the program maximum/);
  });

  it('a non-devnet genesis hash stops everything: nothing else is asked, nothing is sent', async () => {
    const k = await throwawayKey();
    const port = fakePort({ genesis: async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' });
    const t = io(port);
    expect(await run(['init-config', k.file, '--keeper', KEEPER, '--treasury', TREASURY], t.i)).toBe(1);
    expect(t.out.join()).toMatch(/not devnet/);
    expect(port.calls).toEqual([]);
    expect(port.sent).toEqual([]);
  });

  it('dry run simulates and sends nothing; the key never reaches the output', async () => {
    const k = await throwawayKey();
    const port = fakePort();
    const t = io(port);
    expect(await run(['init-config', k.file, '--keeper', KEEPER, '--treasury', TREASURY, '--dry-run'], t.i)).toBe(0);
    expect(port.calls).toContain('simulate');
    expect(port.sent).toEqual([]);
    const text = t.out.join('\n');
    expect(text).toContain(k.signer.address);
    for (const s of k.secrets) expect(text).not.toContain(s);
  });

  it('a real run sends once, prints the signature and the decoded Config', async () => {
    const k = await throwawayKey();
    const cfg = Uint8Array.from([155, 12, 170, 224, 30, 250, 204, 130, ...enc.encode(k.signer.address), ...enc.encode(KEEPER), ...enc.encode(KEEPER), 0, ...enc.encode(WSOL), ...enc.encode(WSOL), 7, 0, ...enc.encode(TREASURY), 254]);
    let sent = false;
    const port = fakePort({ send: async () => { sent = true; }, account: async (a) => (a === PROGRAM ? new Uint8Array(1) : sent ? cfg : null) });
    const t = io(port);
    expect(await run(['init-config', k.file, '--keeper', KEEPER, '--treasury', TREASURY, '--fee-bps', '7'], t.i)).toBe(0);
    const text = t.out.join('\n');
    expect(text).toMatch(/signature: \S{80,}/);
    expect(JSON.parse(text.slice(text.indexOf('{')))).toMatchObject({ admin: k.signer.address, keepers: [KEEPER, KEEPER], paused: false, allowed_quote_mints: [WSOL, WSOL], exec_fee_bps: 7, treasury: TREASURY });
    for (const s of k.secrets) expect(text).not.toContain(s);
  });

  it('show-config says clearly when the program or the Config is missing', async () => {
    const none = io(fakePort());
    expect(await run(['show-config'], none.i)).toBe(1);
    expect(none.out.join()).toMatch(/program account does not exist/);
    const noCfg = io(fakePort({ account: async (a) => (a === PROGRAM ? new Uint8Array(1) : null) }));
    expect(await run(['show-config'], noCfg.i)).toBe(1);
    expect(noCfg.out.join()).toMatch(/Config account does not exist/);
  });

  it('an unreadable key file reports only a generic error, without its path or content', async () => {
    const k = await throwawayKey(true);
    const port = fakePort();
    const t = io(port);
    expect(await run(['init-config', k.file, '--keeper', KEEPER, '--treasury', TREASURY], t.i)).toBe(1);
    const text = t.out.join('\n');
    expect(text).toMatch(/unreadable/);
    expect(text).not.toContain(k.file);
    for (const s of [...k.secrets, '63,']) expect(text).not.toContain(s.slice(0, 20));
    expect(port.sent).toEqual([]);
  });
});
