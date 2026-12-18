FROM node:22-alpine AS builder

WORKDIR /home/node/app

RUN corepack enable && corepack prepare pnpm@12.14.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . ./
RUN pnpm build

FROM node:22-alpine

ARG APP_HOME=/home/node/app

RUN apk add --no-cache gcompat tini git git-lfs su-exec shadow dos2unix \
    && corepack enable && corepack prepare pnpm@12.14.0 --activate

WORKDIR ${APP_HOME}
RUN chown node:node ${APP_HOME}

ENV NODE_ENV=production

COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod && pnpm store prune

COPY --chown=node:node --from=builder /home/node/app/dist ./dist
COPY --chown=node:node --from=builder /home/node/app/public ./public
COPY --chown=node:node --from=builder /home/node/app/default ./default
COPY --chown=node:node --from=builder /home/node/app/src/tokenizers ./src/tokenizers
COPY --chown=node:node --from=builder /home/node/app/docker/docker-entrypoint.sh ./docker-entrypoint.sh

RUN \
  rm -f "config.yaml" || true && \
  mkdir -p config data plugins public/scripts/extensions/third-party backups && \
  chown -R node:node config data plugins public/scripts/extensions/third-party backups && \
  ln -s "./config/config.yaml" "config.yaml" && \
  chmod +x "./docker-entrypoint.sh" && \
  dos2unix "./docker-entrypoint.sh"

RUN git config --global --add safe.directory "*"

EXPOSE 8000

ENTRYPOINT ["tini", "--", "./docker-entrypoint.sh"]
