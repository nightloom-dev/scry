# sandbox

Posts live in `sandbox.config.json` (zod schema in `util/sandbox-config.ts`). `imageText` is the text drawn on the image.
Draw a post PNG like this (from `apps/mobile`):

    magick -size 1080x360 xc:'#07090b' -fill '#f2f5f7' -font DejaVu-Sans-Mono -pointsize 40 \
      -annotate +40+80 'Fresh gem alert' -font DejaVu-Sans-Mono-Bold -pointsize 120 -annotate +40+215 '$BOME' \
      -font DejaVu-Sans-Mono -pointsize 34 -annotate +40+310 'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82' \
      -depth 8 assets/sandbox/gem-post.png
