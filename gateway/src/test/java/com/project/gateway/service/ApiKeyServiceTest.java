package com.project.gateway.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.project.gateway.model.ApiClient;
import com.project.gateway.model.Priority;
import com.project.gateway.service.ApiKeyService.AuthStoreUnavailableException;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.ReactiveHashOperations;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import reactor.core.publisher.Flux;
import reactor.test.StepVerifier;

class ApiKeyServiceTest {

    private ReactiveHashOperations<String, Object, Object> hashOps;
    private ApiKeyService apiKeyService;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        hashOps = mock(ReactiveHashOperations.class);
        when(redisTemplate.opsForHash()).thenReturn(hashOps);
        apiKeyService = new ApiKeyService(redisTemplate);
    }

    @Test
    void hashesKeysDeterministically() {
        String h1 = ApiKeyService.sha256Hex("gw_test_key");
        String h2 = ApiKeyService.sha256Hex("gw_test_key");
        assertThat(h1).isEqualTo(h2).hasSize(64);
        assertThat(h1).isNotEqualTo(ApiKeyService.sha256Hex("gw_other_key"));
    }

    @Test
    void cachesResolvedKeyInMemory() {
        Map<Object, Object> stored = Map.of(
                "id", "client-1",
                "name", "demo",
                "priority", "HIGH",
                "capacity", "25",
                "refillRate", "5.0",
                "enabled", "true");
        when(hashOps.entries(anyString())).thenReturn(Flux.fromIterable(stored.entrySet()));

        StepVerifier.create(apiKeyService.findByRawKey("gw_secret"))
                .assertNext(opt -> assertThat(opt)
                        .contains(new ApiClient("client-1", "demo", Priority.HIGH, 25, 5.0, true)))
                .verifyComplete();

        StepVerifier.create(apiKeyService.findByRawKey("gw_secret"))
                .assertNext(opt -> assertThat(opt).isPresent())
                .verifyComplete();

        verify(hashOps, times(1)).entries(anyString());
    }

    @Test
    void throwsUnavailableWhenRedisDownForUncachedKey() {
        when(hashOps.entries(anyString())).thenReturn(Flux.error(new RuntimeException("Redis down")));

        StepVerifier.create(apiKeyService.findByRawKey("gw_uncached"))
                .expectError(AuthStoreUnavailableException.class)
                .verify();
    }
}
