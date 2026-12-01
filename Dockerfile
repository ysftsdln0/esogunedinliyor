FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=optional

FROM dependencies AS tooling
COPY drizzle.config.ts ./
COPY drizzle ./drizzle
COPY src/server ./src/server
COPY src/config/site.ts ./src/config/site.ts
COPY scripts/cleanup.ts scripts/hash-admin-password.ts scripts/seed-fake*.ts ./scripts/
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
# The standalone trace includes sharp and its platform-specific libvips packages.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
EXPOSE 3000
USER node
CMD ["node", "server.js"]
