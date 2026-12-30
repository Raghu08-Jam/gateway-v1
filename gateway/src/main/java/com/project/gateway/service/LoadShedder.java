package com.project.gateway.service;

import com.project.gateway.model.Priority;
import com.project.gateway.model.SheddingConfig;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

@Service
public class LoadShedder {

    public static final String CONFIG_KEY = "config:shed";
    private static final Logger log = LoggerFactory.getLogger(LoadShedder.class);
    private static final Duration REDIS_TIMEOUT = Duration.ofMillis(200);

    private final ReactiveStringRedisTemplate redisTemplate;
    private final AtomicInteger inFlight = new AtomicInteger(0);
    private final AtomicReference<Double> avgLatencyMs = new AtomicReference<>(0.0);
    private final AtomicReference<SheddingConfig> currentConfig;

    public LoadShedder(
            ReactiveStringRedisTemplate redisTemplate,
            @Value("${gateway.shedding.default-max-in-flight:200}") int defaultMaxInFlight,
            @Value("${gateway.shedding.default-latency-threshold-ms:1000}") long defaultLatencyThresholdMs) {
        this.redisTemplate = redisTemplate;
        this.currentConfig = new AtomicReference<>(
                new SheddingConfig(defaultMaxInFlight, defaultLatencyThresholdMs));
    }

    /**
     * Atomically reserves an in-flight slot if current concurrency is below the priority limit.
     */
    public boolean tryAcquire(Priority priority) {
        int limit = limitFor(priority);
        while (true) {
            int current = inFlight.get();
            if (current >= limit) {
                return false;
            }
            if (inFlight.compareAndSet(current, current + 1)) {
                return true;
            }
        }
    }

    public void release() {
        int updated = inFlight.decrementAndGet();
        if (updated < 0) {
            inFlight.compareAndSet(updated, 0);
        }
    }

    public void recordLatency(double latencyMs) {
        if (latencyMs < 0 || Double.isNaN(latencyMs) || Double.isInfinite(latencyMs)) {
            return;
        }
        avgLatencyMs.updateAndGet(prev -> 0.9 * prev + 0.1 * latencyMs);
    }

    public int getInFlight() {
        return inFlight.get();
    }

    public double getAvgLatencyMs() {
        return avgLatencyMs.get();
    }

    public SheddingConfig getConfig() {
        return currentConfig.get();
    }

    public boolean isDegraded() {
        return avgLatencyMs.get() > currentConfig.get().latencyThresholdMs();
    }

    public int getEffectiveMaxInFlight() {
        SheddingConfig cfg = currentConfig.get();
        if (avgLatencyMs.get() > cfg.latencyThresholdMs()) {
            return Math.max(1, cfg.maxInFlight() / 2);
        }
        return cfg.maxInFlight();
    }

    public int limitFor(Priority priority) {
        return priority.limitFor(getEffectiveMaxInFlight());
    }

    public Mono<SheddingConfig> updateConfig(SheddingConfig newConfig) {
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("maxInFlight", Integer.toString(newConfig.maxInFlight()));
        fields.put("latencyThresholdMs", Long.toString(newConfig.latencyThresholdMs()));
        return redisTemplate.opsForHash()
                .putAll(CONFIG_KEY, fields)
                .doOnSuccess(ignored -> currentConfig.set(newConfig))
                .thenReturn(newConfig);
    }

    public Mono<SheddingConfig> reloadConfigFromRedis() {
        return redisTemplate.opsForHash()
                .entries(CONFIG_KEY)
                .collectMap(e -> e.getKey().toString(), e -> e.getValue().toString())
                .timeout(REDIS_TIMEOUT)
                .map(map -> {
                    SheddingConfig fallback = currentConfig.get();
                    if (map.isEmpty()) {
                        return fallback;
                    }
                    int maxInFlight = parsePositiveInt(map.get("maxInFlight"), fallback.maxInFlight());
                    long threshold = parseMinLong(map.get("latencyThresholdMs"), 50L, fallback.latencyThresholdMs());
                    SheddingConfig loaded = new SheddingConfig(maxInFlight, threshold);
                    currentConfig.set(loaded);
                    return loaded;
                })
                .onErrorResume(ex -> {
                    log.debug("Keeping cached shedding config (Redis reload failed): {}", ex.getMessage());
                    return Mono.just(currentConfig.get());
                });
    }

    @Scheduled(fixedDelay = 5000, initialDelay = 1000)
    public void scheduledReload() {
        reloadConfigFromRedis().subscribe();
    }

    private static int parsePositiveInt(String raw, int fallback) {
        if (raw == null) {
            return fallback;
        }
        try {
            int parsed = Integer.parseInt(raw);
            return parsed >= 1 ? parsed : fallback;
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    private static long parseMinLong(String raw, long min, long fallback) {
        if (raw == null) {
            return fallback;
        }
        try {
            long parsed = Long.parseLong(raw);
            return parsed >= min ? parsed : fallback;
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }
}
