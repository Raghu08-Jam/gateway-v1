package com.project.gateway.model;

/**
 * Server-assigned client priority controlling load-shedding thresholds.
 */
public enum Priority {
    LOW(0.60),
    NORMAL(0.80),
    HIGH(1.00);

    private final double thresholdRatio;

    Priority(double thresholdRatio) {
        this.thresholdRatio = thresholdRatio;
    }

    public double thresholdRatio() {
        return thresholdRatio;
    }

    public int limitFor(int effectiveMaxInFlight) {
        return Math.max(1, (int) Math.floor(effectiveMaxInFlight * thresholdRatio));
    }
}
