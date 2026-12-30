package com.project.gateway.model;

public record ApiClient(
        String id,
        String name,
        Priority priority,
        int capacity,
        double refillRate,
        boolean enabled
) {
}
