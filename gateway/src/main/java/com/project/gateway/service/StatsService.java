package com.project.gateway.service;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@Service
public class StatsService {

    public static final String FIELD_ALLOWED = "allowed";
    public static final String FIELD_LIMITED = "limited";
    public static final String FIELD_SHED = "shed";
    public static final String FIELD_ERRORS = "errors";

    private static final String STATS_PREFIX = "stats:";
    private static final Duration STATS_TTL = Duration.ofHours(1);
    private static final Duration REDIS_TIMEOUT = Duration.ofMillis(200);
    private static final Logger log = LoggerFactory.getLogger(StatsService.class);

    private final ReactiveStringRedisTemplate redisTemplate;

    public record MinuteStats(long minute, String timestamp, long allowed, long limited, long shed, long errors) {}

    public StatsService(ReactiveStringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    public void recordAllowed() {
        incrementAsync(FIELD_ALLOWED);
    }

    public void recordLimited() {
        incrementAsync(FIELD_LIMITED);
    }

    public void recordShed() {
        incrementAsync(FIELD_SHED);
    }

    public void recordError() {
        incrementAsync(FIELD_ERRORS);
    }

    public Mono<Long> increment(String field) {
        long epochMinute = currentEpochMinute();
        String key = STATS_PREFIX + epochMinute;
        return redisTemplate.opsForHash()
                .increment(key, field, 1L)
                .flatMap(count -> redisTemplate.expire(key, STATS_TTL).thenReturn(count))
                .timeout(REDIS_TIMEOUT)
                .onErrorResume(ex -> {
                    log.debug("Failed to record gateway metric '{}': {}", field, ex.getMessage());
                    return Mono.empty();
                });
    }

    private void incrementAsync(String field) {
        increment(field).subscribe();
    }

    public Mono<List<MinuteStats>> getStats(int minutes) {
        int window = Math.max(1, Math.min(60, minutes));
        long currentMinute = currentEpochMinute();
        List<Long> targetMinutes = new ArrayList<>(window);
        for (int i = window - 1; i >= 0; i--) {
            targetMinutes.add(currentMinute - i);
        }

        return Flux.fromIterable(targetMinutes)
                .concatMap(this::fetchMinute)
                .collectList();
    }

    private Mono<MinuteStats> fetchMinute(long epochMinute) {
        String key = STATS_PREFIX + epochMinute;
        String isoTimestamp = Instant.ofEpochSecond(epochMinute * 60L).toString();
        return redisTemplate.opsForHash()
                .entries(key)
                .collectMap(e -> e.getKey().toString(), e -> e.getValue().toString())
                .timeout(REDIS_TIMEOUT)
                .map(map -> new MinuteStats(
                        epochMinute,
                        isoTimestamp,
                        parseLong(map, FIELD_ALLOWED),
                        parseLong(map, FIELD_LIMITED),
                        parseLong(map, FIELD_SHED),
                        parseLong(map, FIELD_ERRORS)))
                .onErrorReturn(new MinuteStats(epochMinute, isoTimestamp, 0, 0, 0, 0));
    }

    public Mono<Boolean> isRedisHealthy() {
        return redisTemplate.getConnectionFactory()
                .getReactiveConnection()
                .ping()
                .timeout(Duration.ofMillis(150))
                .map("PONG"::equalsIgnoreCase)
                .onErrorReturn(false);
    }

    private static long currentEpochMinute() {
        return Instant.now().getEpochSecond() / 60L;
    }

    private static long parseLong(Map<String, String> map, String field) {
        String raw = map.get(field);
        if (raw == null) {
            return 0L;
        }
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            return 0L;
        }
    }
}
