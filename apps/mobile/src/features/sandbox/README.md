# sandbox

Посты — `sandbox.config.json` (схема zod в `util/sandbox-config.ts`). `imageText` — текст на картинке.
PNG рисуется так (из `apps/mobile`):

    magick -size 1080x360 xc:white -font DejaVu-Sans-Mono -pointsize 40 -fill black \
      -annotate +40+110 'Fresh gem alert  $JUP' -pointsize 34 \
      -annotate +40+240 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' assets/sandbox/jup-post.png
