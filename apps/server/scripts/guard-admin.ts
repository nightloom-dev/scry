// One-shot devnet admin for scry_guard: init-config, set-config, show-config. Devnet only: the genesis hash is checked first, there is no mainnet path.
// Usage: see docs/modules/guard-devnet.md. Never prints key material; the keypair file is read only to sign.
import { pathToFileURL } from 'node:url';
import {
  address, createSolanaRpc, getAddressEncoder, getBase64EncodedWireTransaction, getProgramDerivedAddress, getSignatureFromTransaction, signTransaction,
  type Address, type Instruction,
} from '@solana/kit';
import { buildIx, configPda, guardProgramId, loadIdl, readAccount, type Idl } from '../src/guard/ix.js';
import { loadKeeperSigner } from '../src/keeper/keeper.js';
import { WSOL } from '../src/dex/damm-v2.js';
import { compileV0, type Blockhash } from '../src/trade/tx.js';

export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const MAX_EXEC_FEE_BPS = 100; // the program's MAX_EXEC_FEE_BPS
const UPGRADEABLE_LOADER = address('BPFLoaderUpgradeab1e11111111111111111111111');

/** The few RPC calls the script needs; tests supply a fake. */
export type Port = {
  genesis(): Promise<string>;
  blockhash(): Promise<Blockhash>;
  account(a: Address): Promise<Uint8Array | null>;
  simulate(wire: string): Promise<{ err: unknown; logs: readonly string[] }>;
  send(wire: string): Promise<void>;
  confirmed(sig: string): Promise<{ err: unknown } | null>;
};
export type Io = { out(s: string): void; port(url: string): Port; sleep(ms: number): Promise<void> };

export function rpcPort(url: string): Port {
  const rpc = createSolanaRpc(url);
  return {
    genesis: async () => String(await rpc.getGenesisHash().send()),
    blockhash: async () => (await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()).value,
    account: async (a) => {
      const v = (await rpc.getAccountInfo(a, { encoding: 'base64' }).send()).value;
      return v ? new Uint8Array(Buffer.from((v.data as unknown as [string, string])[0], 'base64')) : null;
    },
    simulate: async (wire) => {
      const v = (await rpc.simulateTransaction(wire as never, { encoding: 'base64', commitment: 'confirmed' }).send()).value;
      return { err: v.err, logs: v.logs ?? [] };
    },
    send: async (wire) => { await rpc.sendTransaction(wire as never, { encoding: 'base64', preflightCommitment: 'confirmed' }).send(); },
    confirmed: async (sig) => {
      const v = (await rpc.getSignatureStatuses([sig as never]).send()).value[0];
      return v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized') ? { err: v.err } : null;
    },
  };
}

export type Args = {
  cmd: 'init-config' | 'set-config' | 'show-config';
  keypair?: string; keepers: Address[]; treasury?: Address; feeBps: number; quoteMint2: Address; rpc: string; dryRun: boolean;
};

const usage = `usage: guard-admin.ts <init-config|set-config> <admin-keypair-file> --keeper <addr> [--keeper <addr>] --treasury <addr> [--fee-bps N] [--quote-mint2 <addr>] [--rpc URL] [--dry-run]
       guard-admin.ts show-config [--rpc URL]`;

/** Pure argument check: no file and no network is touched here. */
export function parseArgs(argv: string[]): Args {
  const [cmd, ...rest] = argv;
  if (cmd !== 'init-config' && cmd !== 'set-config' && cmd !== 'show-config') throw new Error(usage);
  const a: Args = { cmd, keepers: [], feeBps: 0, quoteMint2: WSOL, rpc: DEVNET_RPC, dryRun: false };
  for (let i = 0; i < rest.length; i++) {
    const f = rest[i]!;
    const val = () => { const v = rest[++i]; if (v === undefined) throw new Error(`${f} needs a value`); return v; };
    if (f === '--keeper') a.keepers.push(address(val()));
    else if (f === '--treasury') a.treasury = address(val());
    else if (f === '--fee-bps') { const s = val(); if (!/^\d+$/.test(s)) throw new Error('--fee-bps must be a whole number'); a.feeBps = Number(s); }
    else if (f === '--quote-mint2') a.quoteMint2 = address(val());
    else if (f === '--rpc') a.rpc = val();
    else if (f === '--dry-run') a.dryRun = true;
    else if (!f.startsWith('--') && a.keypair === undefined && cmd !== 'show-config') a.keypair = f;
    else throw new Error(`unknown argument ${f}\n${usage}`);
  }
  if (a.feeBps > MAX_EXEC_FEE_BPS) throw new Error(`--fee-bps ${a.feeBps} is above the program maximum ${MAX_EXEC_FEE_BPS}`);
  if (cmd !== 'show-config') {
    if (!a.keypair) throw new Error(`admin keypair file is required\n${usage}`);
    if (a.keepers.length < 1 || a.keepers.length > 2) throw new Error('give one or two --keeper addresses');
    if (!a.treasury) throw new Error('--treasury is required');
  }
  return a;
}

const programDataPda = async (programId: Address) =>
  (await getProgramDerivedAddress({ programAddress: UPGRADEABLE_LOADER, seeds: [getAddressEncoder().encode(programId)] }))[0];

/** The instruction, built from the committed IDL exactly like the server builds its own. */
export async function configIx(idl: Idl, programId: Address, a: Args, admin: Address): Promise<Instruction> {
  const keepers = a.keepers.length === 1 ? [a.keepers[0]!, a.keepers[0]!] : a.keepers;
  const p = { keepers, paused: false, allowed_quote_mints: [WSOL, a.quoteMint2], exec_fee_bps: a.feeBps, treasury: a.treasury };
  const config = await configPda(programId);
  return a.cmd === 'init-config'
    ? buildIx(idl, programId, 'init_config', { admin, config, program: programId, program_data: await programDataPda(programId) }, { p })
    : buildIx(idl, programId, 'set_config', { admin, config }, { p });
}

async function printConfig(idl: Idl, programId: Address, port: Port, io: Io): Promise<boolean> {
  const config = await configPda(programId);
  io.out(`program: ${programId}\nconfig:  ${config}`);
  if (!(await port.account(programId))) { io.out('program account does not exist on this cluster (not deployed yet)'); return false; }
  const data = await port.account(config);
  if (!data) { io.out('Config account does not exist (init-config was not run)'); return false; }
  const c = readAccount(idl, 'Config', data);
  if (!c) { io.out('account at the Config address is not a Config'); return false; }
  io.out(JSON.stringify({ admin: c.admin, keepers: c.keepers, paused: c.paused, allowed_quote_mints: c.allowed_quote_mints, exec_fee_bps: Number(c.exec_fee_bps), treasury: c.treasury }, null, 2));
  return true;
}

/** Runs one command; returns the exit code. Expected failures are printed and returned as 1. */
export async function run(argv: string[], io: Io, idl: Idl = loadIdl(), programOverride?: string): Promise<number> {
  try {
    const a = parseArgs(argv); // fee, counts, addresses: refused before any network call
    const programId = guardProgramId(idl, programOverride);
    const port = io.port(a.rpc);
    if ((await port.genesis()) !== DEVNET_GENESIS) throw new Error('this RPC is not devnet (genesis hash differs): refusing, nothing was sent');
    if (a.cmd === 'show-config') return (await printConfig(idl, programId, port, io)) ? 0 : 1;

    const signer = (await loadKeeperSigner(a.keypair))!; // its errors never carry the path or the content
    const wire = await signTransaction([signer.keyPair], compileV0(signer.address, await port.blockhash(), [await configIx(idl, programId, a, signer.address)]));
    const encoded = getBase64EncodedWireTransaction(wire);
    const sim = await port.simulate(encoded);
    if (sim.err) { io.out(`simulation failed: ${JSON.stringify(sim.err, (_, v) => (typeof v === 'bigint' ? String(v) : v))}\n${sim.logs.join('\n')}`); return 1; }
    io.out(`simulation ok (admin ${signer.address})`);
    if (a.dryRun) { io.out('dry run: nothing was sent'); return 0; }
    const sig = getSignatureFromTransaction(wire);
    await port.send(encoded);
    for (let i = 0; ; i++) {
      const s = await port.confirmed(sig);
      if (s?.err) throw new Error(`transaction ${sig} failed on chain`);
      if (s) break;
      if (i >= 60) throw new Error(`transaction ${sig} not confirmed in 60 s: check it in an explorer, then run show-config`);
      await io.sleep(1000);
    }
    io.out(`signature: ${sig}`);
    await printConfig(idl, programId, port, io);
    return 0;
  } catch (e) {
    io.out(`error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2), { out: (s) => console.log(s), port: rpcPort, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
}
