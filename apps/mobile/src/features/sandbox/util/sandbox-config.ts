import { z } from 'zod'

import raw from '../sandbox.config.json'

export const IMAGE_KEYS = ['jup-post'] as const

// The PNG is drawn with ImageMagick (see the feature README); imageText is the text in the picture, which OCR reads.
const Post = z.object({
  id: z.string().min(1),
  author: z.string().min(1),
  text: z.string().min(1),
  image: z.enum(IMAGE_KEYS).optional(),
  imageText: z.string().min(1).optional(),
}).refine((p) => !p.image || p.imageText, { message: 'imageText is required with image' })
export const SandboxConfig = z.object({ posts: z.array(Post).length(5) })
export type SandboxPost = z.infer<typeof Post>

export const sandboxPosts: SandboxPost[] = SandboxConfig.parse(raw).posts

/** The text PROCESS_TEXT or OCR would hand over for the post: for a screenshot, the text in the picture. */
export const scanText = (p: SandboxPost) => p.imageText ?? p.text
