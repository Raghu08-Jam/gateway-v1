package com.project.gateway.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.project.gateway.model.ApiClient;
import com.project.gateway.model.Priority;
import com.project.gateway.service.ApiKeyService;
import com.project.gateway.service.ApiKeyService.AuthStoreUnavailableException;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class ApiKeyFilterTest {

    private ApiKeyService apiKeyService;
    private GatewayFilterChain chain;
    private ApiKeyFilter filter;

    @BeforeEach
    void setUp() {
        apiKeyService = mock(ApiKeyService.class);
        chain = mock(GatewayFilterChain.class);
        filter = new ApiKeyFilter(apiKeyService);
    }

    @Test
    void rejectsMissingKeyWith401() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/demo/fast"));

        StepVerifier.create(filter.filter(exchange, chain)).verifyComplete();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(exchange);
    }

    @Test
    void rejectsDisabledKeyWith401() {
        var disabled = new ApiClient("1", "off", Priority.LOW, 10, 1.0, false);
        when(apiKeyService.findByRawKey("gw_off")).thenReturn(Mono.just(Optional.of(disabled)));

        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/demo/fast").header("X-API-Key", "gw_off"));

        StepVerifier.create(filter.filter(exchange, chain)).verifyComplete();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(exchange);
    }

    @Test
    void returns503WhenAuthStoreIsUnavailable() {
        when(apiKeyService.findByRawKey("gw_new"))
                .thenReturn(Mono.error(new AuthStoreUnavailableException("down", new RuntimeException())));

        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/demo/fast").header("X-API-Key", "gw_new"));

        StepVerifier.create(filter.filter(exchange, chain)).verifyComplete();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(exchange.getResponse().getHeaders().getFirst("Retry-After")).isEqualTo("1");
        verify(chain, never()).filter(exchange);
    }

    @Test
    void attachesServerSideClientAndContinues() {
        var client = new ApiClient("1", "valid", Priority.LOW, 10, 1.0, true);
        when(apiKeyService.findByRawKey("gw_ok")).thenReturn(Mono.just(Optional.of(client)));

        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/demo/fast")
                        .header("X-API-Key", "gw_ok")
                        .header("X-Priority", "HIGH"));
        when(chain.filter(exchange)).thenReturn(Mono.empty());

        StepVerifier.create(filter.filter(exchange, chain)).verifyComplete();

        ApiClient attached = exchange.getAttribute(ApiKeyFilter.ATTR_API_CLIENT);
        assertThat(attached).isEqualTo(client);
        assertThat(attached.priority()).isEqualTo(Priority.LOW);
        verify(chain).filter(exchange);
    }
}
