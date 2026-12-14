# 07 — LAN and Internet Connectivity Setup (`coturn` & ICE Testing)

**Project:** PeerLink  
**Phase:** Phase 7 (LAN and Internet Connectivity)  

---

## 1. Connectivity Modes Supported

| Scenario | ICE Policy | Expected Candidate Path | Notes |
| :--- | :--- | :--- | :--- |
| **Same Wi-Fi (LAN)** | `all` (Direct-First) | `host` ↔ `host` | Highest throughput, lowest RTT; requires zero TURN bandwidth. |
| **Cross-Network (Home Wi-Fi ↔ Mobile Hotspot)** | `all` (Direct-First) | `srflx` / `prflx` (STUN) or `relay` (TURN) | Direct hole-punching attempted first; falls back to `coturn` under symmetric NAT/CGNAT. |
| **Forced Relay Verification (`E2E-03`)** | `relay` | `relay` ↔ `relay` | Forces `iceTransportPolicy: 'relay'` in PeerLink UI to verify `coturn` routing and relay badge accuracy. |

---

## 2. Linux VPS `coturn` Deployment Checklist

1. Provision a Linux VPS with public IPv4 (and optional IPv6) and sufficient outbound bandwidth headroom.
2. Open firewall / cloud security group ports:
   - `3478/udp` and `3478/tcp` (STUN/TURN)
   - `5349/tcp` (TURNS over TLS)
   - `49152-65535/udp` (TURN media/data relay range)
3. Copy `infrastructure/coturn/turnserver.conf.example` to `turnserver.conf`, generate a strong random `static-auth-secret` (`openssl rand -hex 32`), set `realm`, and configure TLS certificates.
4. Set matching environment variables in `apps/signaling-server/.env`:
   - `STUN_URLS=stun:turn.yourdomain.com:3478`
   - `TURN_URLS=turn:turn.yourdomain.com:3478?transport=udp,turns:turn.yourdomain.com:5349?transport=tcp`
   - `TURN_SHARED_SECRET=<same secret>`
   - `TURN_CREDENTIAL_TTL_SECONDS=300`

---

## 3. Two-Computer Manual Verification Steps

1. **Same Wi-Fi Test (`E2E-01`):** Keep ICE policy on `Direct-First + TURN Fallback`, connect Laptop A and Laptop B, open **Network Monitor**, confirm status reads `Connected - Direct`, and verify `1 MB` / `10 MB` file transfer SHA-256 passes.
2. **Forced Relay Test (`E2E-03`):** Switch ICE policy to `Force TURN Relay ('relay')` on either peer, establish a session (with `TURN_URLS` configured), and confirm Network Monitor shows `Connected - Relayed` with `relay` candidate type.
3. **Cross-Network / Mobile Hotspot Test (`E2E-02`):** Put Laptop B on a cellular hotspot, connect to Laptop A, and record whether ICE converged to `Direct` or `Relayed` and whether `Restart ICE` recovers cleanly after toggling Wi-Fi off/on.
