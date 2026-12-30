package com.project.gateway.filter;

import com.project.gateway.error.GatewayResponses;
import com.project.gateway.model.ApiClient;
import com.project.gateway.service.LoadShedder;
import com.project.gateway.service.StatsService;
import java.util.concurrent.TimeUnit;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.core.publisher.SignalType;

/**
 * Filter 2: Memory-only priority-based load shedding running ahead of rate limiting
 * so an overloaded gateway does minimal work per rejected request.
 */
@Component
public class LoadSheddingFilter implements GlobalFilter, Ordered {

    public static final int ORDER = -200;

    private final LoadShedder loadShedder;
    private final StatsService statsService;

    public LoadSheddingFilter(LoadShedder loadShedder, StatsService statsService) {
        this.loadShedder = loadShedder;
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

        if (!loadShedder.tryAcquire(client.priority())) {
            statsService.recordShed();
            exchange.getResponse().getHeaders().set("X-Load-Shed", "true");
            exchange.getResponse().getHeaders().set("X-Client-Priority", client.priority().name());
            return GatewayResponses.writeError(
                    exchange,
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "Service Unavailable",
                    "Gateway is overloaded for priority " + client.priority().name(),
                    "1");
        }

        long startNanos = System.nanoTime();
        return chain.filter(exchange)
                .doFinally(signalType -> finalizeRequest(exchange, startNanos, signalType));
    }

    private void finalizeRequest(ServerWebExchange exchange, long startNanos, SignalType signalType) {
        loadShedder.release();

        if (Boolean.TRUE.equals(exchange.getAttribute(RateLimitFilter.ATTR_RATE_LIMITED))) {
            return;
        }

        double elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);
        if (signalType == SignalType.ON_ERROR) {
            loadShedder.recordLatency(elapsedMs);
            statsService.recordError();
            return;
        }
        if (signalType == SignalType.CANCEL) {
            return;
        }

        loadShedder.recordLatency(elapsedMs);
        HttpStatusCode status = exchange.getResponse().getStatusCode();
        if (status != null && status.is5xxServerError()) {
            statsService.recordError();
        } else {
            statsService.recordAllowed();
        }
    }
}
