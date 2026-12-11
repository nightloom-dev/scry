import { z } from 'zod'

import raw from '../sandbox.config.json'

export const IMAGE_KEYS = ['jup-post'] as const

const Post = z.object({
  id: z.string().min(1),
  author: z.string().min(1),
  text: z.string().min(1),
  image: z.enum(IMAGE_KEYS).optional(),
})
export const SandboxConfig = z.object({ posts: z.array(Post).length(4) })
export type SandboxPost = z.infer<typeof Post>

export const sandboxPosts: SandboxPost[] = SandboxConfig.parse(raw).posts
