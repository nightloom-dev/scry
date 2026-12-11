import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from './i18n/en'

const APP = join(__dirname, '../app')
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
const files = walk(APP).filter((f) => f.endsWith('.tsx'))
const rel = files.map((f) => f.slice(APP.length + 1).replace(/\.tsx$/, ''))

describe('маршруты §4.5', () => {
  it.each([
    'onboarding/[step]',
    '(tabs)/shields',
    '(tabs)/discover',
    '(tabs)/history',
    '(tabs)/settings',
    'sandbox',
    'drill',
    'xray/token/[mint]',
    'xray/wallet/[address]',
    'xray/ticker/[symbol]',
    'xray/rwa/[id]',
    'incident/[id]',
    'receipt/[hash]',
  ])('есть %s', (r) => expect(rel).toContain(r))

  it('все screen.*-ключи экранов есть в en', () => {
    const ids = new Set<string>()
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/<ShellUiStub id="(\w+)"|t\(.screen\.(\w+)\.title.\)/g)) ids.add((m[1] ?? m[2])!)
    ;['shields', 'discover', 'history', 'settings', 'incident', 'sandbox', 'onboarding'].forEach((i) => ids.add(i))
    expect(ids.size).toBeGreaterThanOrEqual(12)
    for (const id of ids) {
      expect(en).toHaveProperty(`screen.${id}.title`)
      expect(en).toHaveProperty(`screen.${id}.desc`)
    }
  })
})
