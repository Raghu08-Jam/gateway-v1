package com.project.gateway.filter;

import com.project.gateway.error.GatewayResponses;
import com.project.gateway.service.ApiKeyService;
import com.project.gateway.service.ApiKeyService.AuthStoreUnavailableException;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * Filter 1: Authenticates {@code X-API-Key} using SHA-256 hash lookup backed by a 30s cache.
 * Priority is always loaded from the server-side record, never from client headers.
 */
@Component
public class ApiKeyFilter implements GlobalFilter, Ordered {

    public static final String API_KEY_HEADER = "X-API-Key";
    public static final String ATTR_API_CLIENT = "gateway.apiClient";
    public static final int ORDER = -300;

    private final ApiKeyService apiKeyService;

    public ApiKeyFilter(ApiKeyService apiKeyService) {
        this.apiKeyService = apiKeyService;
    }

    @Override
    public int getOrder() {
        return ORDER;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        String rawKey = exchange.getRequest().getHeaders().getFirst(API_KEY_HEADER);
        if (rawKey == null || rawKey.isBlank()) {
            return GatewayResponses.writeError(
                    exchange,
                    HttpStatus.UNAUTHORIZED,
                    "Unauthorized",
                    "Missing X-API-Key header",
                    null);
        }

        return apiKeyService.findByRawKey(rawKey)
                .flatMap(maybeClient -> {
                    if (maybeClient.isEmpty()) {
                        return GatewayResponses.writeError(
                                exchange,
                                HttpStatus.UNAUTHORIZED,
                                "Unauthorized",
                                "Invalid API key",
                                null);
                    }
                    var client = maybeClient.get();
                    if (!client.enabled()) {
                        return GatewayResponses.writeError(
                                exchange,
                                HttpStatus.UNAUTHORIZED,
                                "Unauthorized",
                                "API key is disabled",
                                null);
                    }
                    exchange.getAttributes().put(ATTR_API_CLIENT, client);
                    return chain.filter(exchange);
                })
                .onErrorResume(AuthStoreUnavailableException.class, ex ->
                        GatewayResponses.writeError(
                                exchange,
                                HttpStatus.SERVICE_UNAVAILABLE,
                                "Service Unavailable",
                                "Authentication store temporarily unavailable",
                                "1"));
    }
}
