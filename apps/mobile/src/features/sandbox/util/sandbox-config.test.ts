import { extractEntities } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import raw from '../sandbox.config.json'

import { buildResolveRequest } from '../../overlay/util/overlay-flow'
import { sandboxPosts, SandboxConfig, type SandboxPost, scanText } from './sandbox-config'

const kinds: Record<string, string> = { rug: 'address', truncated: 'truncated', wallet: 'address', screenshot: 'address', rwa: 'ticker' }
describe('sandbox.config.json (AC-6/AC-7)', () => {
  it('is valid against the schema', () => {
    expect(SandboxConfig.safeParse(raw).success).toBe(true)
  })

  it.each(raw.posts.map((p) => [p.id, p] as const))('post %s: extractEntities finds an entity', (id, p) => {
    expect(extractEntities(scanText(p as SandboxPost)).map((e) => e.kind)).toContain(kinds[id])
  })

  it.each(sandboxPosts.map((p) => [p.id, p] as const))('tap on post %s: the PROCESS_TEXT path builds a resolve request', (_id, p) => {
    expect(buildResolveRequest({ text: scanText(p) })).not.toBeNull()
  })
})
