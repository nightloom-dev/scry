import { extractEntities } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import raw from '../sandbox.config.json'

import { SandboxConfig } from './sandbox-config'

const kinds: Record<string, string> = { truncated: 'truncated', wallet: 'address', screenshot: 'address', rwa: 'ticker' }
describe('sandbox.config.json (AC-6/AC-7)', () => {
  it('валиден по схеме', () => {
    expect(SandboxConfig.safeParse(raw).success).toBe(true)
  })

  it.each(raw.posts.map((p) => [p.id, p] as const))('пост %s: extractEntities находит сущность', (id, p) => {
    expect(extractEntities(('imageText' in p ? p.imageText : p.text) as string).map((e) => e.kind)).toContain(kinds[id])
  })
})
