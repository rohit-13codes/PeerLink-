FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY apps/signaling-server/package.json apps/signaling-server/

RUN npm ci --workspace=@peerlink/shared-types --workspace=@peerlink/signaling-server --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared-types/ packages/shared-types/
COPY apps/signaling-server/ apps/signaling-server/

RUN npm --workspace=@peerlink/shared-types run build \
  && npm --workspace=@peerlink/signaling-server run prisma:generate \
  && npm --workspace=@peerlink/signaling-server run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared-types/package.json ./packages/shared-types/
COPY --from=builder /app/packages/shared-types/dist ./packages/shared-types/dist
COPY --from=builder /app/apps/signaling-server/package.json ./apps/signaling-server/
COPY --from=builder /app/apps/signaling-server/prisma ./apps/signaling-server/prisma
COPY --from=builder /app/apps/signaling-server/dist ./apps/signaling-server/dist

EXPOSE 4000
CMD ["node", "apps/signaling-server/dist/server.js"]
