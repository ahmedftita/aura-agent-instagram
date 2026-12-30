# Multi-stage production Dockerfile for AuraDigital Social Agent
FROM node:20-alpine AS client-builder
WORKDIR /app
COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci --workspace=client --include-workspace-root
COPY client ./client
RUN npm --workspace=client run build

FROM node:20-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci --omit=dev --workspace=server --include-workspace-root
COPY server ./server
COPY --from=client-builder /app/client/dist ./client/dist
RUN mkdir -p server/uploads && chown -R node:node /app
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:${PORT:-5000}/api/health || exit 1
CMD ["node", "server/src/server.js"]
