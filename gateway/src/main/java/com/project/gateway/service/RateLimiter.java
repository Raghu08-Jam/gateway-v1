package com.project.gateway.service;

import com.project.gateway.model.ApiClient;
import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

@Service
public class RateLimiter {

    private static final String BUCKET_PREFIX = "bucket:";
    private static final Duration REDIS_TIMEOUT = Duration.ofMillis(100);
    private static final Logger log = LoggerFactory.getLogger(RateLimiter.class);

    private final ReactiveStringRedisTemplate redisTemplate;
    @SuppressWarnings("rawtypes")
    private final RedisScript<List> tokenBucketScript;

    public record RateLimitDecision(boolean allowed, long remainingTokens, boolean failOpen) {}

    @SuppressWarnings("rawtypes")
    public RateLimiter(
            ReactiveStringRedisTemplate redisTemplate,
            RedisScript<List> tokenBucketScript) {
        this.redisTemplate = redisTemplate;
        this.tokenBucketScript = tokenBucketScript;
    }

    /**
     * Atomically consumes one token from the client's Redis bucket.
     * Fails open if Redis is unavailable or exceeds the 100 ms timeout.
     */
    public Mono<RateLimitDecision> check(ApiClient client) {
        String key = BUCKET_PREFIX + client.id();
        List<String> keys = List.of(key);
        List<String> args = List.of(
                Integer.toString(client.capacity()),
                Double.toString(client.refillRate()));

        return redisTemplate.execute(tokenBucketScript, keys, args)
                .next()
                .timeout(REDIS_TIMEOUT)
                .map(result -> {
                    if (result == null || result.size() < 2) {
                        log.warn("Unexpected Lua token bucket response for client={}; failing open", client.id());
                        return new RateLimitDecision(true, client.capacity(), true);
                    }
                    long allowed = toLong(result.get(0), 1L);
                    long remaining = toLong(result.get(1), 0L);
                    return new RateLimitDecision(allowed == 1L, remaining, false);
                })
                .defaultIfEmpty(new RateLimitDecision(true, client.capacity(), true))
                .onErrorResume(ex -> {
                    log.warn("Redis rate limiter unavailable for client={}; failing open: {}",
                            client.id(), ex.getMessage());
                    return Mono.just(new RateLimitDecision(true, client.capacity(), true));
                });
    }

    private static long toLong(Object value, long fallback) {
        if (value instanceof Number n) {
            return n.longValue();
        }
        if (value instanceof String s) {
            try {
                return (long) Double.parseDouble(s);
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }
        return fallback;
    }
}
