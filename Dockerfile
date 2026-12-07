# syntax=docker/dockerfile:1

# Node 24 is the LTS line that @types/node in package.json targets.
ARG NODE_IMAGE=node:24-alpine

# All dependencies: compiler, Prisma CLI. postinstall runs `prisma generate`,
# so the schema has to be in place before `npm ci`. Migrations are copied
# later, only where they are used, so a new migration keeps this layer cached.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma/schema.prisma ./prisma/
RUN --mount=type=cache,target=/root/.npm npm ci

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# One-off job: applies pending migrations and exits. It is the only image
# that carries the Prisma CLI; the app replicas never touch the schema.
FROM deps AS migrate
ENV NODE_ENV=production
COPY prisma/migrations ./prisma/migrations
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# Production dependencies only. `npm ci --omit=dev` is not enough: prisma and
# typescript are optional peers of @prisma/client, so npm keeps them (and
# ~250 MB of Prisma CLI dependencies). Dropping devDependencies first makes
# npm install exactly the production tree, at the versions from the lockfile.
# Scripts are skipped: the generated client is already compiled into dist/.
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm pkg delete devDependencies \
 && npm install --omit=dev --ignore-scripts --no-audit --no-fund

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/main.js"]
