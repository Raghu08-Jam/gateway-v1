# API Gateway v1: Rate Limiting and Load Shedding

A reactive API gateway built with **Spring Boot 4.2.1**, **Spring Cloud Gateway (WebFlux)**, **Redis 8**, **React + Vite + Recharts**, and **Caddy 2**.

Every client request flows through one gateway before reaching the demo backend:

1. **API Key Filter (`-300`)** — SHA-256 hashes `X-API-Key` and checks a 30-second Caffeine cache backed by Redis (`apikey:{sha256}`). Unknown or disabled keys get `401`. Uncached keys during a Redis outage get `503`.
2. **Load Shedding Filter (`-200`)** — Memory-only concurrency check using an `AtomicInteger` and server-side priority thresholds (`LOW`: 60%, `NORMAL`: 80%, `HIGH`: 100%). Halves effective `maxInFlight` when EWMA latency exceeds the configured threshold. Over-limit requests get `503 Service Unavailable` with `Retry-After`.
3. **Rate Limit Filter (`-100`)** — Executes an atomic Redis Lua token bucket script (`bucket:{id}`) with a 100 ms timeout. Exhausted buckets get `429 Too Many Requests` with `Retry-After`. Fails open with a warning log if Redis is unreachable.
4. **Proxy & Telemetry** — Forwards `/api/demo/**` to the demo service (3 s response timeout, `StripPrefix=2`). Releases in-flight count and records latency + per-minute counters in Reactor `doFinally`.

## Repository layout

```text
gateway-v1/
├── gateway/          Spring Boot WebFlux gateway, Lua script, Admin API, JUnit 5 tests
├── demo-service/     Reactive demo backend (/fast, /slow, /fail) on port 8081
├── frontend/         React + Vite + Recharts control plane served by Caddy 2
├── load-tests/       k6 scripts (ratelimit.js, shedding.js)
├── docker-compose.yml
└── .env.example
```

## Quick start (Docker Compose)

1. Copy `.env.example` to `.env` and set credentials:

   ```bash
   cp .env.example .env
   ```

   Use `SITE_ADDRESS=:80` for local HTTP testing, or your domain name (e.g. `gateway.example.com`) for automatic HTTPS via Caddy.

2. Start all services:

   ```bash
   docker compose up -d --build
   ```

3. Open `http://localhost` (or your domain) and sign in with `ADMIN_USER` / `ADMIN_PASSWORD`.

Only Caddy (`80`/`443`) is exposed. Redis, the gateway, and the demo service stay on the private Docker network.

## Admin API

All `/admin/**` endpoints use stateless HTTP Basic authentication.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/admin/keys` | List API clients (hashes and raw keys omitted) |
| `POST` | `/admin/keys` | Create a client (returns raw `gw_...` key once) |
| `PUT` | `/admin/keys/{id}` | Update name, priority, capacity, refill rate, enabled |
| `DELETE` | `/admin/keys/{id}` | Revoke key and delete its token bucket |
| `GET` | `/admin/config/shedding` | Read shedding settings and effective limit |
| `PUT` | `/admin/config/shedding` | Update `maxInFlight` and `latencyThresholdMs` |
| `GET` | `/admin/stats?minutes=15` | Per-minute `allowed`, `limited`, `shed`, `errors` |
| `GET` | `/admin/live` | In-flight count, EWMA latency, Redis health, limits |

## Local development & tests

```bash
# Gateway unit tests
mvn -f gateway/pom.xml test

# Build demo backend
mvn -f demo-service/pom.xml package -DskipTests

# Frontend dev server / build
cd frontend && npm install && npm run build
```

## Load testing with k6

```bash
# Rate limiting: create a key with capacity=10, refillRate=1
k6 run -e BASE_URL=http://localhost -e API_KEY=<raw-key> load-tests/ratelimit.js

# Load shedding: set maxInFlight=20, give both keys large bucket capacity
k6 run -e BASE_URL=http://localhost -e LOW_KEY=<low> -e HIGH_KEY=<high> load-tests/shedding.js
```

## Verification scenarios

- **Invalid key:** `curl -i -H "X-API-Key: nope" http://localhost/api/demo/fast` → `401`
- **Rate limit:** Capacity `10`, refill `1/s`, send 30 fast requests → ~10 `200`, rest `429`
- **Refill:** Wait 5 seconds, send again → ~5 `200`
- **Shedding:** `maxInFlight=20`, run `shedding.js` against `/slow` → `LOW` receives `503` first
- **Redis down:** Stop the `redis` container → cached keys continue (fail-open rate limiting); uncached keys return `503`
- **Recovery:** Stop load → `inFlight` returns to `0`

## Known limitations (v1)

- Single VM deployment is a single point of failure.
- In-flight counter is tracked per gateway instance.
- Route changes require redeploying `application.yml`.
- Thresholds are tuned manually (no adaptive concurrency controller yet).

Fixes for these known limitations will be introduced in **v2**, which requires more time to build and test.
