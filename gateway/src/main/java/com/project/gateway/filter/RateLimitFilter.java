package com.project.gateway.filter;

import com.project.gateway.error.GatewayResponses;
import com.project.gateway.model.ApiClient;
import com.project.gateway.service.RateLimiter;
import com.project.gateway.service.StatsService;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * Filter 3: Distributed atomic token bucket rate limiter backed by Redis Lua scripting.
 * Fails open when Redis is unreachable or exceeds the 100 ms timeout.
 */
@Component
public class RateLimitFilter implements GlobalFilter, Ordered {

    public static final String ATTR_RATE_LIMITED = "gateway.rateLimited";
    public static final int ORDER = -100;

    private final RateLimiter rateLimiter;
    private final StatsService statsService;

    public RateLimitFilter(RateLimiter rateLimiter, StatsService statsService) {
        this.rateLimiter = rateLimiter;
        this.statsService = statsService;
    }

    @Override
    public int getOrder() {
        return ORDER;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        ApiClient client = exchange.getAttribute(ApiKeyFilter.ATTR_API_CLIENT);
        if (client == null) {
            return GatewayResponses.writeError(
                    exchange,
                    HttpStatus.UNAUTHORIZED,
                    "Unauthorized",
                    "Missing authenticated client context",
                    null);
        }

        return rateLimiter.check(client)
                .flatMap(decision -> {
                    exchange.getResponse().getHeaders().set(
                            "X-RateLimit-Remaining", Long.toString(decision.remainingTokens()));
                    exchange.getResponse().getHeaders().set(
                            "X-RateLimit-Limit", Integer.toString(client.capacity()));
                    if (decision.failOpen()) {
                        exchange.getResponse().getHeaders().set("X-RateLimit-Fallback", "fail-open");
                    }
                    if (!decision.allowed()) {
                        exchange.getAttributes().put(ATTR_RATE_LIMITED, Boolean.TRUE);
                        statsService.recordLimited();
                        long retryAfter = Math.max(1L, (long) Math.ceil(1.0 / client.refillRate()));
                        return GatewayResponses.writeError(
                                exchange,
                                HttpStatus.TOO_MANY_REQUESTS,
                                "Too Many Requests",
                                "Rate limit exceeded for client " + client.name(),
                                Long.toString(retryAfter));
                    }
                    return chain.filter(exchange);
                });
    }
}
