import { z } from 'zod'

import raw from '../sandbox.config.json'

export const IMAGE_KEYS = ['jup-post'] as const

// PNG рисуется ImageMagick (см. README фичи); imageText — текст на картинке, его читает OCR.
const Post = z.object({
  id: z.string().min(1),
  author: z.string().min(1),
  text: z.string().min(1),
  image: z.enum(IMAGE_KEYS).optional(),
  imageText: z.string().min(1).optional(),
}).refine((p) => !p.image || p.imageText, { message: 'imageText is required with image' })
export const SandboxConfig = z.object({ posts: z.array(Post).length(4) })
export type SandboxPost = z.infer<typeof Post>

export const sandboxPosts: SandboxPost[] = SandboxConfig.parse(raw).posts
