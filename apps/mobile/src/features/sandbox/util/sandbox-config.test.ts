import { extractEntities } from '@scry/shared'
import { describe, expect, it } from 'vitest'

import raw from '../sandbox.config.json'

import { SandboxConfig } from './sandbox-config'

const kinds: Record<string, string> = { truncated: 'truncated', wallet: 'address', screenshot: 'address', rwa: 'ticker' }
// Адрес поста-скриншота лежит на картинке (OCR), поэтому проверяем его строку, а не подпись.
const screenshotText = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN $JUP'

describe('sandbox.config.json (AC-6/AC-7)', () => {
  it('валиден по схеме', () => {
    expect(SandboxConfig.safeParse(raw).success).toBe(true)
  })

  it.each(raw.posts.map((p) => [p.id, p] as const))('пост %s: extractEntities находит сущность', (id, p) => {
    const text = id === 'screenshot' ? screenshotText : p.text
    expect(extractEntities(text).map((e) => e.kind)).toContain(kinds[id])
  })
})
