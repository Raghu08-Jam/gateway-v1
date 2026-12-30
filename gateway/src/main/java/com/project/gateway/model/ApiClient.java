package com.project.gateway.model;

/**
 * Stored API client record persisted in Redis under {@code apikey:{sha256}}.
 */
public record ApiClient(
        String id,
        String name,
        Priority priority,
        int capacity,
        double refillRate,
        boolean enabled
) {
}
