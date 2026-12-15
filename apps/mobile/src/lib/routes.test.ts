import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from './i18n/en'

const APP = join(__dirname, '../app')
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
const files = walk(APP).filter((f) => f.endsWith('.tsx'))
const rel = files.map((f) => f.slice(APP.length + 1).replace(/\.tsx$/, ''))

describe('routes', () => {
  it.each([
    'onboarding/[step]',
    '(tabs)/scan',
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
  ])('has %s', (r) => expect(rel).toContain(r))

  it.each([
    'onboarding', 'scan', 'shields', 'discover', 'history', 'settings', 'sandbox', 'drill',
    'xray_token', 'xray_wallet', 'xray_ticker', 'xray_rwa', 'incident', 'receipt',
  ])('screen.%s: title and desc in en', (id) => {
    expect(en).toHaveProperty([`screen.${id}.title`])
    expect(en).toHaveProperty([`screen.${id}.desc`])
  })
})
