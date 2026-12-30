package com.project.gateway.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.project.gateway.model.ApiClient;
import com.project.gateway.model.Priority;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import reactor.core.publisher.Flux;
import reactor.test.StepVerifier;

class RateLimiterTest {

    private ReactiveStringRedisTemplate redisTemplate;
    @SuppressWarnings("rawtypes")
    private RedisScript<List> script;
    private RateLimiter rateLimiter;
    private ApiClient client;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        redisTemplate = mock(ReactiveStringRedisTemplate.class);
        script = mock(RedisScript.class);
        rateLimiter = new RateLimiter(redisTemplate, script);
        client = new ApiClient("c-1", "test-client", Priority.NORMAL, 10, 2.0, true);
    }

    @Test
    void allowsRequestWhenLuaReturnsOne() {
        when(redisTemplate.execute(eq(script), anyList(), anyList()))
                .thenReturn(Flux.just(List.of(1L, 9L)));

        StepVerifier.create(rateLimiter.check(client))
                .assertNext(decision -> {
                    assertThat(decision.allowed()).isTrue();
                    assertThat(decision.remainingTokens()).isEqualTo(9L);
                    assertThat(decision.failOpen()).isFalse();
                })
                .verifyComplete();
    }

    @Test
    void rejectsRequestWhenLuaReturnsZero() {
        when(redisTemplate.execute(eq(script), anyList(), anyList()))
                .thenReturn(Flux.just(List.of(0L, 0L)));

        StepVerifier.create(rateLimiter.check(client))
                .assertNext(decision -> {
                    assertThat(decision.allowed()).isFalse();
                    assertThat(decision.remainingTokens()).isZero();
                    assertThat(decision.failOpen()).isFalse();
                })
                .verifyComplete();
    }

    @Test
    void failsOpenWhenRedisErrors() {
        when(redisTemplate.execute(eq(script), anyList(), anyList()))
                .thenReturn(Flux.error(new RuntimeException("Connection refused")));

        StepVerifier.create(rateLimiter.check(client))
                .assertNext(decision -> {
                    assertThat(decision.allowed()).isTrue();
                    assertThat(decision.failOpen()).isTrue();
                })
                .verifyComplete();
    }
}
