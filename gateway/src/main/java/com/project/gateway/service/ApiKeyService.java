package com.project.gateway.service;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.project.gateway.model.ApiClient;
import com.project.gateway.model.Priority;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@Service
public class ApiKeyService {

    public static final String INDEX_KEY = "apikeys";
    private static final String KEY_PREFIX = "apikey:";
    private static final String BUCKET_PREFIX = "bucket:";
    private static final Duration CACHE_TTL = Duration.ofSeconds(30);
    private static final Duration REDIS_TIMEOUT = Duration.ofMillis(100);
    private static final Logger log = LoggerFactory.getLogger(ApiKeyService.class);

    private final ReactiveStringRedisTemplate redisTemplate;
    private final Cache<String, Optional<ApiClient>> keyCache;
    private final SecureRandom secureRandom = new SecureRandom();

    public ApiKeyService(ReactiveStringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
        this.keyCache = Caffeine.newBuilder()
                .expireAfterWrite(CACHE_TTL)
                .maximumSize(10_000)
                .build();
    }

    public record CreatedKey(ApiClient client, String apiKey) {}

    public static class AuthStoreUnavailableException extends RuntimeException {
        public AuthStoreUnavailableException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    public static String sha256Hex(String rawKey) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashed = digest.digest(rawKey.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hashed);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 algorithm unavailable", e);
        }
    }

    /**
     * Looks up a raw API key via a 30s in-memory Caffeine cache backed by Redis.
     * Throws {@link AuthStoreUnavailableException} when Redis fails for an uncached key.
     */
    public Mono<Optional<ApiClient>> findByRawKey(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) {
            return Mono.just(Optional.empty());
        }
        String hash = sha256Hex(rawKey.trim());
        Optional<ApiClient> cached = keyCache.getIfPresent(hash);
        if (cached != null) {
            return Mono.just(cached);
        }
        return fetchFromRedis(hash)
                .timeout(REDIS_TIMEOUT)
                .map(client -> {
                    Optional<ApiClient> present = Optional.of(client);
                    keyCache.put(hash, present);
                    return present;
                })
                .defaultIfEmpty(Optional.empty())
                .doOnNext(result -> {
                    if (result.isEmpty()) {
                        keyCache.put(hash, Optional.empty());
                    }
                })
                .onErrorMap(ex -> {
                    log.warn("Redis unavailable while verifying uncached API key hash prefix={}: {}",
                            hash.substring(0, 8), ex.getMessage());
                    return new AuthStoreUnavailableException("Authentication store temporarily unavailable", ex);
                });
    }

    private Mono<ApiClient> fetchFromRedis(String hash) {
        return redisTemplate.opsForHash()
                .entries(KEY_PREFIX + hash)
                .collectMap(entry -> entry.getKey().toString(), entry -> entry.getValue().toString())
                .flatMap(map -> {
                    if (map.isEmpty()) {
                        return Mono.empty();
                    }
                    return Mono.justOrEmpty(fromHashMap(map));
                });
    }

    public Flux<ApiClient> listClients() {
        return redisTemplate.opsForHash()
                .entries(INDEX_KEY)
                .flatMap(entry -> fetchFromRedis(entry.getValue().toString()))
                .sort(Comparator.comparing(ApiClient::name, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(ApiClient::id));
    }

    public Mono<CreatedKey> createClient(
            String name, Priority priority, int capacity, double refillRate, boolean enabled) {
        String id = UUID.randomUUID().toString();
        String rawKey = generateRawKey();
        String hash = sha256Hex(rawKey);
        ApiClient client = new ApiClient(id, name.trim(), priority, capacity, refillRate, enabled);

        Map<String, String> fields = toHashMap(client);
        return redisTemplate.opsForHash()
                .putAll(KEY_PREFIX + hash, fields)
                .then(redisTemplate.opsForHash().put(INDEX_KEY, id, hash))
                .doOnSuccess(ignored -> keyCache.put(hash, Optional.of(client)))
                .thenReturn(new CreatedKey(client, rawKey));
    }

    public Mono<Optional<ApiClient>> updateClient(
            String id, String name, Priority priority, int capacity, double refillRate, boolean enabled) {
        return redisTemplate.opsForHash()
                .get(INDEX_KEY, id)
                .map(Object::toString)
                .flatMap(hash -> fetchFromRedis(hash)
                        .flatMap(existing -> {
                            ApiClient updated = new ApiClient(
                                    id,
                                    name.trim(),
                                    priority,
                                    capacity,
                                    refillRate,
                                    enabled);
                            return redisTemplate.opsForHash()
                                    .putAll(KEY_PREFIX + hash, toHashMap(updated))
                                    .doOnSuccess(ignored -> keyCache.put(hash, Optional.of(updated)))
                                    .thenReturn(Optional.of(updated));
                        }))
                .defaultIfEmpty(Optional.empty());
    }

    public Mono<Boolean> deleteClient(String id) {
        return redisTemplate.opsForHash()
                .get(INDEX_KEY, id)
                .map(Object::toString)
                .flatMap(hash -> redisTemplate.delete(KEY_PREFIX + hash, BUCKET_PREFIX + id)
                        .then(redisTemplate.opsForHash().remove(INDEX_KEY, id))
                        .doOnSuccess(ignored -> keyCache.invalidate(hash))
                        .thenReturn(true))
                .defaultIfEmpty(false);
    }

    private String generateRawKey() {
        byte[] bytes = new byte[24];
        secureRandom.nextBytes(bytes);
        return "gw_" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static Map<String, String> toHashMap(ApiClient client) {
        Map<String, String> map = new LinkedHashMap<>();
        map.put("id", client.id());
        map.put("name", client.name());
        map.put("priority", client.priority().name());
        map.put("capacity", Integer.toString(client.capacity()));
        map.put("refillRate", Double.toString(client.refillRate()));
        map.put("enabled", Boolean.toString(client.enabled()));
        return map;
    }

    private static Optional<ApiClient> fromHashMap(Map<String, String> map) {
        try {
            String id = map.get("id");
            String name = map.get("name");
            String priority = map.get("priority");
            String capacity = map.get("capacity");
            String refillRate = map.get("refillRate");
            String enabled = map.get("enabled");
            if (id == null || name == null || priority == null || capacity == null || refillRate == null) {
                return Optional.empty();
            }
            return Optional.of(new ApiClient(
                    id,
                    name,
                    Priority.valueOf(priority),
                    Integer.parseInt(capacity),
                    Double.parseDouble(refillRate),
                    enabled == null || Boolean.parseBoolean(enabled)));
        } catch (IllegalArgumentException ex) {
            log.warn("Skipping malformed API key entry in Redis: {}", ex.getMessage());
            return Optional.empty();
        }
    }
}
