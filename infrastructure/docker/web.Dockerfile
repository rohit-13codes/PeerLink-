FROM node:22-alpine AS builder
WORKDIR /app

ARG VITE_API_BASE_URL=http://localhost:4000
ARG VITE_WS_URL=ws://localhost:4000/ws
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_WS_URL=${VITE_WS_URL}

COPY package.json package-lock.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/messaging-protocol/package.json packages/messaging-protocol/
COPY packages/webrtc-engine/package.json packages/webrtc-engine/
COPY packages/transfer-engine/package.json packages/transfer-engine/
COPY apps/web/package.json apps/web/

RUN npm ci --workspace=@peerlink/shared-types --workspace=@peerlink/messaging-protocol --workspace=@peerlink/webrtc-engine --workspace=@peerlink/transfer-engine --workspace=@peerlink/web --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/ packages/
COPY apps/web/ apps/web/

RUN npm --workspace=@peerlink/shared-types run build \
  && npm --workspace=@peerlink/messaging-protocol run build \
  && npm --workspace=@peerlink/webrtc-engine run build \
  && npm --workspace=@peerlink/transfer-engine run build \
  && npm --workspace=@peerlink/web run build

FROM nginx:1.27-alpine
COPY infrastructure/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
