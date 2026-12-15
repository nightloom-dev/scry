# sandbox

Posts live in `sandbox.config.json` (zod schema in `util/sandbox-config.ts`). `imageText` is the text drawn on the image.
Draw a post PNG like this (from `apps/mobile`):

    magick -size 1080x360 xc:'#07090b' -font DejaVu-Sans-Mono -pointsize 40 -fill '#f2f5f7' \
      -annotate +40+110 'Fresh gem alert  $JUP' -pointsize 34 \
      -annotate +40+240 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' assets/sandbox/jup-post.png
