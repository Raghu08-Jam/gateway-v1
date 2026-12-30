package com.project.gateway.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.project.gateway.model.Priority;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;

class LoadShedderTest {

    private LoadShedder loadShedder;

    @BeforeEach
    void setUp() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        loadShedder = new LoadShedder(redisTemplate, 10, 1000L);
    }

    @Test
    void enforcesPriorityThresholds() {
        // maxInFlight=10 => LOW: 6, NORMAL: 8, HIGH: 10
        assertThat(loadShedder.limitFor(Priority.LOW)).isEqualTo(6);
        assertThat(loadShedder.limitFor(Priority.NORMAL)).isEqualTo(8);
        assertThat(loadShedder.limitFor(Priority.HIGH)).isEqualTo(10);

        for (int i = 0; i < 6; i++) {
            assertThat(loadShedder.tryAcquire(Priority.LOW)).isTrue();
        }
        assertThat(loadShedder.tryAcquire(Priority.LOW)).isFalse();
        assertThat(loadShedder.tryAcquire(Priority.NORMAL)).isTrue();
        assertThat(loadShedder.tryAcquire(Priority.NORMAL)).isTrue();
        assertThat(loadShedder.tryAcquire(Priority.NORMAL)).isFalse();
        assertThat(loadShedder.tryAcquire(Priority.HIGH)).isTrue();
        assertThat(loadShedder.tryAcquire(Priority.HIGH)).isTrue();
        assertThat(loadShedder.tryAcquire(Priority.HIGH)).isFalse();
        assertThat(loadShedder.getInFlight()).isEqualTo(10);

        for (int i = 0; i < 12; i++) {
            loadShedder.release();
        }
        assertThat(loadShedder.getInFlight()).isZero();
    }

    @Test
    void halvesEffectiveMaxInFlightWhenLatencyExceedsThreshold() {
        // Push EWMA above 1000ms
        for (int i = 0; i < 40; i++) {
            loadShedder.recordLatency(2000);
        }
        assertThat(loadShedder.isDegraded()).isTrue();
        assertThat(loadShedder.getEffectiveMaxInFlight()).isEqualTo(5);
        assertThat(loadShedder.limitFor(Priority.LOW)).isEqualTo(3);

        // Recover below threshold
        for (int i = 0; i < 40; i++) {
            loadShedder.recordLatency(50);
        }
        assertThat(loadShedder.isDegraded()).isFalse();
        assertThat(loadShedder.getEffectiveMaxInFlight()).isEqualTo(10);
    }
}
