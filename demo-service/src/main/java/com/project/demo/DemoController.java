package com.project.demo;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
public class DemoController {

    private static final long MIN_DELAY_MS = 50;
    private static final long MAX_DELAY_MS = 5000;

    @GetMapping("/fast")
    public Mono<Map<String, Object>> fast() {
        Map<String, Object> body = Map.of(
                "endpoint", "fast",
                "status", "ok",
                "timestamp", Instant.now().toString());
        return Mono.just(body);
    }

    @GetMapping("/slow")
    public Mono<Map<String, Object>> slow(
            @RequestParam(name = "delayMs", defaultValue = "500") long delayMs) {
        long clamped = Math.max(MIN_DELAY_MS, Math.min(MAX_DELAY_MS, delayMs));
        return Mono.delay(Duration.ofMillis(clamped))
                .map(tick -> {
                    Map<String, Object> body = Map.of(
                            "endpoint", "slow",
                            "status", "ok",
                            "delayMs", clamped,
                            "timestamp", Instant.now().toString());
                    return body;
                });
    }

    @GetMapping("/fail")
    public Mono<ResponseEntity<Map<String, Object>>> fail() {
        Map<String, Object> body = Map.of(
                "endpoint", "fail",
                "status", "error",
                "error", "Simulated backend failure",
                "timestamp", Instant.now().toString());
        return Mono.just(ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(body));
    }
}
