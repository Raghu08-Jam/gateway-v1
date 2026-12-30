package com.project.gateway.error;

import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebExceptionHandler;
import reactor.core.publisher.Mono;

@Component
@Order(-2)
public class GlobalErrorHandler implements WebExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalErrorHandler.class);

    @Override
    public Mono<Void> handle(ServerWebExchange exchange, Throwable ex) {
        if (exchange.getResponse().isCommitted()) {
            return Mono.error(ex);
        }

        HttpStatus status = resolveStatus(ex);
        String message = resolveMessage(status, ex);

        if (status.is5xxServerError()) {
            log.warn("Gateway error on {} {}: {} ({})",
                    exchange.getRequest().getMethod(),
                    exchange.getRequest().getPath().value(),
                    status.value(),
                    ex.getMessage());
        }

        return GatewayResponses.writeError(exchange, status, status.getReasonPhrase(), message, null);
    }

    private HttpStatus resolveStatus(Throwable ex) {
        if (ex instanceof ResponseStatusException rse) {
            HttpStatus resolved = HttpStatus.resolve(rse.getStatusCode().value());
            return resolved != null ? resolved : HttpStatus.INTERNAL_SERVER_ERROR;
        }
        if (ex instanceof TimeoutException
                || ex.getClass().getSimpleName().contains("Timeout")) {
            return HttpStatus.GATEWAY_TIMEOUT;
        }
        String msg = ex.getMessage() != null ? ex.getMessage().toLowerCase() : "";
        if (msg.contains("connection refused") || msg.contains("failed to connect")) {
            return HttpStatus.BAD_GATEWAY;
        }
        return HttpStatus.INTERNAL_SERVER_ERROR;
    }

    private String resolveMessage(HttpStatus status, Throwable ex) {
        if (ex instanceof ResponseStatusException rse && rse.getReason() != null) {
            return rse.getReason();
        }
        return switch (status) {
            case GATEWAY_TIMEOUT -> "Upstream service timed out";
            case BAD_GATEWAY -> "Upstream service is unreachable";
            case SERVICE_UNAVAILABLE -> "Service temporarily unavailable";
            default -> "Unexpected gateway error";
        };
    }
}
