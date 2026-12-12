# Server image: one image, `command` picks api or worker. Build context = repo root:
#   docker build -f infra/Dockerfile .
# Allow-list: only what the install and the server need goes into the image.
FROM node:24-slim
RUN npm i -g pnpm@12.28.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
# the committed scry_guard IDL: apps/server/src/guard/ix.ts reads it at /app/programs/scry-guard/idl
COPY programs/scry-guard/idl programs/scry-guard/idl
RUN pnpm install --frozen-lockfile --filter @scry/server...
ENV NODE_ENV=production
WORKDIR /app/apps/server
# Files stay root-owned: the runtime user cannot write to /app.
USER node
CMD ["pnpm", "run", "api"]
