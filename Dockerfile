FROM node:22-bookworm-slim AS base

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable

WORKDIR /app

FROM base AS build

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile || pnpm install

COPY tsconfig.json tsdown.config.ts vite.config.ts ./
COPY src ./src
COPY web ./web
RUN pnpm build

FROM base AS runtime

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV ALINT_WORK_ROOT=/tmp/alint-github-app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
RUN pnpm install --prod --frozen-lockfile || pnpm install --prod

COPY --from=build /app/dist ./dist

EXPOSE 3000

CMD ["node", "dist/index.mjs"]
