# syntax=docker/dockerfile:1

# 1. Build the web app.
FROM oven/bun:1.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# 2. Only what the server needs at runtime.
FROM oven/bun:1.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

# 3. The image that runs.
FROM oven/bun:1.5-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4600 \
    PLUTUS_DATA_DIR=/data
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY drizzle ./drizzle
COPY src/core ./src/core
COPY src/server ./src/server
COPY src/mcp ./src/mcp
COPY scripts/reset-password.ts ./scripts/reset-password.ts
# The database, seed.json and payslips (data/deel) live in one volume, owned by the unprivileged user.
RUN mkdir -p /data/deel && chown -R bun:bun /data
USER bun
VOLUME /data
EXPOSE 4600
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "fetch('http://localhost:'+(process.env.PORT||4600)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["bun", "src/server/main.ts"]
