# API Gateway v1: Rate Limiting and Load Shedding

Final-year project architecture · Spring Boot + React

## 1. What we are building

All client requests go through one gateway before reaching a backend service. The gateway checks who is calling, rejects callers who send too much, and drops less important requests when the system is overloaded. A small dashboard manages API keys and shows live traffic.

| Term | Question it answers | Response |
| --- | --- | --- |
| Rate limiting | Is **this client** sending too much? | 429 Too Many Requests |
| Load shedding | Is **the system** too busy, whoever is calling? | 503 Service Unavailable |

**In scope:** API key authentication, token bucket rate limiting, priority-based load shedding, admin dashboard, demo backend, Docker deployment.

**Out of scope for v1:** Kubernetes, Kafka, service discovery, OAuth, billing, editing routes from the UI.

## 2. Tech stack

| Layer | Choice | Reason |
| --- | --- | --- |
| Language | Java 21 | Long-term support release |
| Gateway | Spring Boot 4.2.1, Spring Cloud 2026.0.1 (Gateway WebFlux) | Non-blocking proxy with routing built in |
| Store | Redis 8 | Fast counters and atomic Lua scripts; also holds API keys, so no second database |
| Frontend | React, Vite, Recharts | Simple to build and demo |
| Web server | Caddy 2 | Serves the UI, proxies requests, gets HTTPS certificates automatically |
| Deployment | Docker Compose on one Linux VM | One command to run everything |
| Testing | JUnit 5, Testcontainers, k6 | Unit, integration and load tests |

## 3. High-level architecture

```
  API clients              Admin (browser)
       |                          |
       +------------+-------------+
                    |  HTTPS
             +------v------+
             |    Caddy    |---- serves React build
             +------+------+
          /api/*    |    /admin/*
             +------v---------------------------+
             |      Spring Boot Gateway         |
             |  1. API key filter               |
             |  2. Load shedding filter         |<----> Redis
             |  3. Rate limit filter            |
             |  4. Route and proxy              |
             |  Admin REST API                  |
             +------+---------------------------+
                    |
             +------v------+
             | Demo service|  /fast  /slow  /fail
             +-------------+
```

Only Caddy is exposed to the internet. Redis, the gateway and the demo service stay on the private Docker network.

## 4. Request flow

1. The client calls `/api/demo/fast` with the header `X-API-Key`.
2. **API key filter:** hashes the key with SHA-256 and looks it up (cached in memory for 30 seconds). Unknown key: 401.
3. **Load shedding filter:** compares the number of requests in progress with the limit for this client's priority. Over the limit: 503 with `Retry-After`.
4. **Rate limit filter:** runs a Lua script in Redis that takes one token. No token left: 429 with `Retry-After`.
5. The gateway forwards the request, with a 3 second response timeout.
6. When the request finishes, fails or is cancelled, the in-progress counter is reduced and statistics are recorded.

Shedding runs before rate limiting because it needs only memory, so an overloaded gateway does less work per rejected request.

## 5. Rate limiting design

Each client has a bucket. It holds at most `capacity` tokens and refills at `refillRate` tokens per second. Each request costs one token. This allows short bursts while controlling the average rate.

The read and update must be atomic, or two requests could spend the same token. A Lua script gives this:

```lua
-- KEYS[1] = bucket:{clientId}  ARGV[1] = capacity  ARGV[2] = refill per second
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = tonumber(t[1]) + tonumber(t[2]) / 1000000

local data = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(data[1]) or capacity
local ts = tonumber(data[2]) or now
tokens = math.min(capacity, tokens + math.max(0, now - ts) * rate)

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', now)
redis.call('EXPIRE', KEYS[1], math.ceil(capacity / rate) + 1)
return { allowed, math.floor(tokens) }
```

`refillRate` must be greater than zero; validate this in the admin API.

**If Redis is down:** allow the request (fail open), log a warning, and use a 100 ms Redis timeout. This keeps the service up but removes rate limits for that period. Keys that are not already cached cannot be verified, so reject them with 503.

## 6. Load shedding design

The gateway keeps one `AtomicInteger` of requests in progress. With `maxInFlight = 200`:

| Priority | Example | Rejected when in progress reaches |
| --- | --- | --- |
| LOW | Reports, batch jobs | 60% (120) |
| NORMAL | Ordinary users | 80% (160) |
| HIGH | Payments, paid users | 100% (200) |

**Latency signal:** keep a moving average of backend response time, `avg = 0.9 * avg + 0.1 * latest`. If it goes above 1000 ms, halve `maxInFlight` until it recovers.

Priority is stored against the API key on the server. It is never read from a client header, or everyone would claim HIGH.

Reduce the counter in Reactor's `doFinally`, so that errors, timeouts and cancelled requests are also counted down.

## 7. Data model (Redis)

| Key | Type | Fields |
| --- | --- | --- |
| `apikey:{sha256}` | Hash | id, name, priority, capacity, refillRate, enabled |
| `apikeys` | Hash | id to sha256, for listing and deleting |
| `bucket:{id}` | Hash | tokens, ts |
| `config:shed` | Hash | maxInFlight, latencyThresholdMs |
| `stats:{epochMinute}` | Hash | allowed, limited, shed, errors (expires after 1 hour) |

Turn on Redis append-only persistence so keys survive restarts.

## 8. Admin API

Protected with Spring Security HTTP Basic, over HTTPS only. The username and password come from environment variables.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/admin/keys` | List clients |
| POST | `/admin/keys` | Create a client; the raw key is shown once |
| PUT | `/admin/keys/{id}` | Change limits, priority, enabled |
| DELETE | `/admin/keys/{id}` | Revoke a key |
| GET | `/admin/config/shedding` | Read shedding settings |
| PUT | `/admin/config/shedding` | Update shedding settings |
| GET | `/admin/stats?minutes=15` | Traffic counts per minute |
| GET | `/admin/live` | Current in-progress count and average latency |

Key changes take effect within 30 seconds (cache expiry). Shedding settings are reloaded every 5 seconds.

## 9. Backend structure

```
gateway/src/main/java/com/project/gateway/
  GatewayApplication.java
  config/      SecurityConfig, RedisConfig
  filter/      ApiKeyFilter, LoadSheddingFilter, RateLimitFilter
  service/     ApiKeyService, RateLimiter, LoadShedder, StatsService
  admin/       KeyController, ConfigController, StatsController
  model/       ApiClient, Priority, SheddingConfig
  error/       GlobalErrorHandler
gateway/src/main/resources/
  application.yml
  scripts/token_bucket.lua
```

Dependencies: `spring-cloud-starter-gateway-server-webflux`, `spring-boot-starter-data-redis-reactive`, `spring-boot-starter-security`, `spring-boot-starter-validation`, `spring-boot-starter-actuator`, `caffeine`.

The three filters implement `GlobalFilter` and `Ordered`. Never make blocking calls inside them.

```yaml
spring:
  data:
    redis:
      host: ${REDIS_HOST:localhost}
      timeout: 100ms
  cloud:
    gateway:
      server:
        webflux:
          httpclient:
            connect-timeout: 1000
            response-timeout: 3s
          routes:
            - id: demo
              uri: http://demo:8081
              predicates:
                - Path=/api/demo/**
              filters:
                - StripPrefix=2
```

## 10. Frontend design

| Page | Contents |
| --- | --- |
| Login | Username and password, kept only in memory |
| Dashboard | Cards for in progress and latency; chart of allowed, limited, shed and errors |
| API keys | Table with create, edit, disable and delete |
| Settings | Maximum in progress and latency threshold |
| Test console | Send N requests with a chosen key and count 200, 429 and 503 |

```
frontend/src/
  api/client.js
  pages/       Login, Dashboard, Keys, Settings, TestConsole
  components/  StatCard, TrafficChart, KeyForm
  App.jsx
```

The dashboard polls every 2 seconds. WebSockets are not needed in v1.

## 11. Deployment

```
project/
  gateway/        Dockerfile
  demo-service/   Dockerfile
  frontend/       Dockerfile, Caddyfile
  load-tests/     ratelimit.js, shedding.js
  docker-compose.yml
  .env            (not committed to Git)
```

**docker-compose.yml**

```yaml
services:
  redis:
    image: redis:8-alpine
    command: redis-server --appendonly yes
    volumes: [redis-data:/data]
    restart: unless-stopped
  demo:
    build: ./demo-service
    restart: unless-stopped
  gateway:
    build: ./gateway
    environment:
      REDIS_HOST: redis
      ADMIN_USER: ${ADMIN_USER}
      ADMIN_PASSWORD: ${ADMIN_PASSWORD}
    depends_on: [redis, demo]
    restart: unless-stopped
  web:
    build: ./frontend
    environment:
      SITE_ADDRESS: ${SITE_ADDRESS}
    ports: ["80:80", "443:443"]
    volumes: [caddy-data:/data]
    depends_on: [gateway]
    restart: unless-stopped
volumes:
  redis-data:
  caddy-data:
```

**Gateway Dockerfile** (the demo service uses the same one)

```dockerfile
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -q clean package -DskipTests

FROM eclipse-temurin:21-jre
COPY --from=build /app/target/*.jar /app.jar
ENTRYPOINT ["java","-jar","/app.jar"]
```

**Frontend Dockerfile**

```dockerfile
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
```

**Caddyfile**

```
{$SITE_ADDRESS}

handle /api/* {
    reverse_proxy gateway:8080
}
handle /admin/* {
    reverse_proxy gateway:8080
}
handle {
    root * /srv
    try_files {path} /index.html
    file_server
}
```

The React app must not use `/admin` or `/api` as its own page routes, because Caddy sends those to the gateway.

**Steps:**

1. Rent a small VM (2 vCPU, 4 GB RAM is a comfortable size) and install Docker.
2. Point a domain at it and set `SITE_ADDRESS`, `ADMIN_USER` and `ADMIN_PASSWORD` in `.env`.
3. Open ports 80 and 443, then run `docker compose up -d --build`.

For local testing set `SITE_ADDRESS=:80`.

## 12. Testing and demo

| Test | How | Expected result |
| --- | --- | --- |
| Invalid key | Call with a random key | 401 |
| Rate limit | Capacity 10, refill 1/s, send 30 quickly | About 10 succeed, the rest get 429 |
| Refill | Wait 5 seconds and retry | About 5 succeed |
| Shedding | Set maxInFlight to 20, run k6 against `/slow` with LOW and HIGH keys | LOW gets 503 first |
| Redis down | Stop the Redis container | Recently used keys still work until the cache expires |
| Recovery | Stop the load | In-progress count returns to 0 |

Give test keys a large capacity during the shedding test, so that rate limiting does not hide the result.

Record real numbers from your k6 runs (requests per second, p95 latency, with and without shedding) and put them in your report.

## 13. Six-week build plan

| Week | Deliverable |
| --- | --- |
| 1 | Demo service and gateway routing |
| 2 | API keys and admin API |
| 3 | Rate limiting and its tests |
| 4 | Load shedding and statistics |
| 5 | React dashboard |
| 6 | Docker, deployment, load tests, report |

## 14. Limitations and viva questions

**Known limitations:** one VM is a single point of failure; the in-progress limit is counted per gateway instance; routes need a redeploy to change; thresholds are tuned by hand.

- **Why token bucket and not fixed window?** A fixed window can let through twice the limit around the window boundary.
- **Why Redis and not a Java map?** Limits stay shared across several gateway instances and survive a gateway restart.
- **Why Lua?** The script runs atomically, so there is no race between reading and writing.
- **Why WebFlux?** A gateway mostly waits on the network, and non-blocking I/O handles many waiting requests with few threads.
- **What would v2 add?** Multiple gateway instances, adaptive concurrency limits, circuit breakers, and Prometheus with Grafana.
