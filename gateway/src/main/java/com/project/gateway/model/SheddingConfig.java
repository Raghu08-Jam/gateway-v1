package com.project.gateway.model;

import jakarta.validation.constraints.Min;

/**
 * Dynamic load shedding configuration persisted in Redis under {@code config:shed}.
 */
public record SheddingConfig(
        @Min(value = 1, message = "maxInFlight must be at least 1")
        int maxInFlight,
        @Min(value = 50, message = "latencyThresholdMs must be at least 50")
        long latencyThresholdMs
) {
}
