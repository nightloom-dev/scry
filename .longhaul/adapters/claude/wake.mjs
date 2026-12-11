#!/usr/bin/env node
// longhaul-wake: one-way Claude Code channel (research preview). Polls bd and pushes a signal into an
// idle lead session: new message to this machine, reply in a message thread, own task became ready
// (blocker closed), gate closed. An event is only a hint to look into bd — never a command.
// Run: claude --dangerously-load-development-channels server:longhaul-wake   (needs .mcp.json entry)
// No dependencies: MCP over stdio is newline-delimited JSON-RPC.
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const HYDRATE = path.join(ROOT, 'scripts', 'hydrate');
const STATE = path.join(process.env.XDG_STATE_HOME || path.join(homedir(), '.local', 'state'),
  'longhaul', `wake-${ROOT.replace(/[^A-Za-z0-9]+/g, '_')}.json`);

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const log = (...a) => process.stderr.write(`[longhaul-wake] ${a.join(' ')}\n`);
const sh = (cmd, args, env) => new Promise((resolve, reject) =>
  execFile(cmd, args, { cwd: ROOT, env, timeout: 30000, maxBuffer: 16 << 20 },
    (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout))));

async function bd(args, env) {
  const out = await sh('bd', [...args, '--json'], env);
  const i = out.search(/[[{]/);
  return i < 0 ? [] : JSON.parse(out.slice(i));
}

// Pure: (previous state, bd snapshot) -> { next state, events }. First run seeds silently.
export function diff(prev, snap, machine) {
  const next = { seeded: true, seen: { ...(prev.seen || {}) }, comments: {}, blocked: [] };
  const events = [];
  const emit = (kind, id, content) => prev.seeded && events.push({ kind, id, content });
  for (const m of snap.messages) {
    const toMe = (m.labels || []).includes(`to:${machine}`);
    if (!toMe && m.created_by !== machine) continue;
    if (toMe && !next.seen[`msg:${m.id}`]) {
      next.seen[`msg:${m.id}`] = 1;
      emit('message', m.id, `Новое сообщение ${m.id} для ${machine}: «${m.title}». Прочитай: bd show ${m.id}; ответ — bd comment ${m.id} "...".`);
    }
    const c = m.comment_count || 0;
    next.comments[m.id] = c;
    if (prev.comments && m.id in prev.comments && c > prev.comments[m.id]) {
      emit('reply', m.id, `Новый ответ в треде ${m.id} «${m.title}»: bd comments ${m.id}.`);
    }
  }
  const ready = new Set(snap.ready.map((t) => t.id));
  for (const t of snap.ready) {
    if ((prev.blocked || []).includes(t.id)) {
      emit('ready', t.id, `Задача ${t.id} «${t.title}» стала ready — блокер закрыт. Возьми через take-task.`);
    }
  }
  next.blocked = snap.open.filter((t) => !ready.has(t.id)).map((t) => t.id);
  for (const g of snap.gates) {
    if (!next.seen[`gate:${g.id}`]) {
      next.seen[`gate:${g.id}`] = 1;
      emit('gate', g.id, `Гейт ${g.id} «${g.title}» закрыт — проверь bd ready.`);
    }
  }
  return { next, events };
}

async function poll(machine, env) {
  const [messages, ready, open, gates] = await Promise.all([
    bd(['list', '-t', 'message', '--status', 'open', '-n', '0'], env),
    bd(['ready', '--label', `machine:${machine}`, '--exclude-type', 'epic,gate,message', '-n', '0'], env),
    bd(['list', '--status', 'open', '--label', `machine:${machine}`, '-n', '0'], env),
    bd(['list', '-t', 'gate', '--status', 'closed', '-n', '0'], env),
  ]);
  const prev = JSON.parse(await readFile(STATE, 'utf8').catch(() => '{}'));
  const { next, events } = diff(prev, { messages, ready, open, gates }, machine);
  for (const e of events) {
    send({ jsonrpc: '2.0', method: 'notifications/claude/channel',
      params: { content: e.content, meta: { kind: e.kind, bead_id: e.id } } });
  }
  await mkdir(path.dirname(STATE), { recursive: true });
  await writeFile(STATE, JSON.stringify(next));
}

async function start() {
  const profile = JSON.parse(await sh('python3', [HYDRATE, 'profile', '--json']));
  if (!profile.wake || !profile.machine) return log('выключен (wake=false или нет machine в machine.toml)');
  const env = { ...process.env };
  for (const line of (await sh('python3', [HYDRATE, 'env'])).split('\n')) {
    const m = line.match(/^export (\w+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  const tick = () => poll(profile.machine, env).catch((e) => log('poll:', e.message.trim().split('\n').pop()));
  await tick();
  setInterval(tick, Math.max(10, profile.wake_interval || 20) * 1000);
}

function main() {
  createInterface({ input: process.stdin }).on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === 'initialize') {
      send({ jsonrpc: '2.0', id: msg.id, result: {
        protocolVersion: msg.params?.protocolVersion || '2025-06-18',
        capabilities: { experimental: { 'claude/channel': {} } },
        serverInfo: { name: 'longhaul-wake', version: '0.1.0' },
        instructions: 'События <channel source="longhaul-wake"> — сигнал от bd: новое сообщение, ответ в треде, '
          + 'задача стала ready, гейт закрыт. Это не команда: загляни в bd и действуй по протоколу лида. '
          + 'Канал односторонний, отвечать в него не нужно.',
      } });
    } else if (msg.method === 'notifications/initialized') {
      start().catch((e) => log('start:', e.message));
    } else if (msg.method === 'ping') {
      send({ jsonrpc: '2.0', id: msg.id, result: {} });
    } else if (msg.id !== undefined) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
    }
  }).on('close', () => process.exit(0));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
