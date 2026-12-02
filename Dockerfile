FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=optional

FROM dependencies AS tooling
COPY drizzle.config.ts ./
COPY drizzle ./drizzle
COPY src/server ./src/server
# Server code imports shared contracts and helpers (e.g. bot-check -> upload-contract).
COPY src/lib ./src/lib
COPY src/config/site.ts ./src/config/site.ts
COPY scripts/cleanup.ts scripts/backfill-covers.ts scripts/hash-admin-password.ts scripts/seed-fake*.ts ./scripts/
USER node
CMD ["npm", "run", "db:migrate"]

FROM dependencies AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
# Git does not track an empty public directory.
RUN mkdir -p public && npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
EXPOSE 3000
USER node
CMD ["node", "server.js"]
