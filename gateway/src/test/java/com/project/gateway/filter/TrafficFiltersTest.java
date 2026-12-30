package com.project.gateway.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.project.gateway.model.ApiClient;
import com.project.gateway.model.Priority;
import com.project.gateway.service.LoadShedder;
import com.project.gateway.service.RateLimiter;
import com.project.gateway.service.RateLimiter.RateLimitDecision;
import com.project.gateway.service.StatsService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class TrafficFiltersTest {

    private StatsService statsService;
    private LoadShedder loadShedder;
    private RateLimiter rateLimiter;
    private GatewayFilterChain chain;

    @BeforeEach
    void setUp() {
        statsService = mock(StatsService.class);
        loadShedder = new LoadShedder(mock(ReactiveStringRedisTemplate.class), 10, 1000L);
        rateLimiter = mock(RateLimiter.class);
        chain = mock(GatewayFilterChain.class);
    }

    @Test
    void loadSheddingFilterReturns503AndReleasesOnErrorAndCancel() {
        var filter = new LoadSheddingFilter(loadShedder, statsService);
        var lowClient = new ApiClient("1", "low", Priority.LOW, 100, 10.0, true);

        // Fill up to LOW limit (6 of 10)
        for (int i = 0; i < 6; i++) {
            assertThat(loadShedder.tryAcquire(Priority.LOW)).isTrue();
        }
        var shedExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/demo/slow"));
        shedExchange.getAttributes().put(ApiKeyFilter.ATTR_API_CLIENT, lowClient);

        StepVerifier.create(filter.filter(shedExchange, chain)).verifyComplete();

        assertThat(shedExchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(shedExchange.getResponse().getHeaders().getFirst("Retry-After")).isEqualTo("1");
        verify(statsService).recordShed();
        verify(chain, never()).filter(shedExchange);

        // Release slots and verify error path decrements counter
        for (int i = 0; i < 6; i++) {
            loadShedder.release();
        }
        var errExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/demo/fail"));
        errExchange.getAttributes().put(ApiKeyFilter.ATTR_API_CLIENT, lowClient);
        when(chain.filter(errExchange)).thenReturn(Mono.error(new RuntimeException("boom")));

        StepVerifier.create(filter.filter(errExchange, chain))
                .expectErrorMessage("boom")
                .verify();

        assertThat(loadShedder.getInFlight()).isZero();
        verify(statsService).recordError();
    }

    @Test
    void rateLimitFilterReturns429WithRetryAfterWhenEmpty() {
        var filter = new RateLimitFilter(rateLimiter, statsService);
        var client = new ApiClient("1", "burst", Priority.NORMAL, 10, 0.5, true);
        when(rateLimiter.check(client)).thenReturn(Mono.just(new RateLimitDecision(false, 0, false)));

        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/demo/fast"));
        exchange.getAttributes().put(ApiKeyFilter.ATTR_API_CLIENT, client);

        StepVerifier.create(filter.filter(exchange, chain)).verifyComplete();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(exchange.getResponse().getHeaders().getFirst("Retry-After")).isEqualTo("2");
        assertThat(exchange.getAttribute(RateLimitFilter.ATTR_RATE_LIMITED)).isEqualTo(Boolean.TRUE);
        verify(statsService).recordLimited();
        verify(chain, never()).filter(exchange);
    }

    @Test
    void rateLimitFilterSetsFailOpenHeaderAndProceeds() {
        var filter = new RateLimitFilter(rateLimiter, statsService);
        var client = new ApiClient("1", "burst", Priority.NORMAL, 10, 2.0, true);
        when(rateLimiter.check(client)).thenReturn(Mono.just(new RateLimitDecision(true, 10, true)));

        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/demo/fast"));
        exchange.getAttributes().put(ApiKeyFilter.ATTR_API_CLIENT, client);
        when(chain.filter(exchange)).thenReturn(Mono.empty());

        StepVerifier.create(filter.filter(exchange, chain)).verifyComplete();

        assertThat(exchange.getResponse().getHeaders().getFirst("X-RateLimit-Fallback")).isEqualTo("fail-open");
        verify(chain).filter(exchange);
    }
}
