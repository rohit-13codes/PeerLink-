# 14 — Production Deployment & Operations Runbook

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 14 (Deployment, Documentation, and Research Release)

---

## 1. Production Architecture Topology

PeerLink deploys cleanly across five coordinated components:
1. **Frontend Static App (`apps/web`):** Built via Vite (`npm run build`) and served behind HTTPS CDN or Nginx ([web.Dockerfile](../../infrastructure/docker/web.Dockerfile), [nginx.conf](../../infrastructure/docker/nginx.conf)).
2. **Signaling & Auth Service (`apps/signaling-server`):** Node.js Express + `ws` server requiring persistent WebSocket support over `WSS` ([signaling-server.Dockerfile](../../infrastructure/docker/signaling-server.Dockerfile)).
3. **PostgreSQL Database (`postgres:16-alpine`):** Stores accounts, peer profiles, contacts, expiring invitations, consent records, anonymized transfer/telemetry metadata, experiments, and model registry versions.
4. **STUN/TURN Infrastructure (`coturn`):** Deployed on a Linux VPS with public IPv4/UDP-TCP firewall rules ([coturn compose](../../infrastructure/coturn/docker-compose.yml), [turnserver.conf.example](../../infrastructure/coturn/turnserver.conf.example)).
5. **Analytics & ML Service (`services/ml-service`):** FastAPI + Scikit-learn inference API (`uvicorn app.main:app`) reachable over private Docker/loopback network from `signaling-server` ([ml-service.Dockerfile](../../infrastructure/docker/ml-service.Dockerfile)).

---

## 2. Containerized Stack Deployment

1. Copy `infrastructure/.env.production.example` to `infrastructure/.env` and populate secrets (`POSTGRES_PASSWORD`, `CORS_ORIGIN`, `VITE_API_BASE_URL`, `VITE_WS_URL`, `TURN_URLS`, `TURN_SHARED_SECRET`).
2. Build and start the stack:
   ```bash
   docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env up -d --build
   ```
3. Run database migrations once PostgreSQL is healthy:
   ```bash
   docker compose -f infrastructure/docker-compose.yml exec signaling-server npx --workspace=@peerlink/signaling-server prisma migrate deploy
   ```
4. Place TLS termination (Caddy, Nginx, or Cloudflare Tunnel/Proxy) in front of `:8080` (`https://peerlink.example.com`) and `:4000` (`https://api.peerlink.example.com` + `wss://api.peerlink.example.com/ws`), forwarding `Origin`, `Cookie`, `Upgrade`, and `Connection` headers.

---

## 3. Linux VPS `coturn` STUN/TURN Setup

- Open UDP/TCP `3478`, TLS TCP `5349`, and the configured RTP relay UDP port range (`49152–65535` or restricted range matching `turnserver.conf`).
- Ensure `static-auth-secret` in `/etc/coturn/turnserver.conf` matches `TURN_SHARED_SECRET` on `signaling-server` so `/api/ice-config` issues 5-minute short-lived HMAC TURN credentials (`ADR-008`).
- Monitor TURN bandwidth budgets closely: `Forced TURN Relay` routes binary DataChannel traffic through the relay server and incurs VPS egress charges.

---

## 4. Health Monitoring & Security Checklist

- **Liveness Probes:** Poll `GET /health` on `signaling-server` (confirms Express + PostgreSQL latency) and `GET http://127.0.0.1:8000/health` on `ml-service` (confirms loaded model versions).
- **HTTPS / WSS & Cookie Flags:** When `NODE_ENV=production`, `signaling-server` enforces `trust proxy`, `Secure` cookies, CSP headers, strict `CORS_ORIGIN` + WebSocket `Origin` allowlists, and `64 KiB` WebSocket max payloads.
- **No Unconfigured Dev Fallback in Production:** `PEERLINK_DEV_IN_MEMORY=1` is ignored whenever `NODE_ENV=production`, ensuring production fails closed if `DATABASE_URL` is absent.
