package com.project.gateway.admin;

import com.project.gateway.model.SheddingConfig;
import com.project.gateway.service.LoadShedder;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/admin/config/shedding")
public class ConfigController {

    private final LoadShedder loadShedder;

    public ConfigController(LoadShedder loadShedder) {
        this.loadShedder = loadShedder;
    }

    public record SheddingConfigView(
            int maxInFlight,
            long latencyThresholdMs,
            int effectiveMaxInFlight,
            boolean degraded
    ) {
    }

    @GetMapping
    public Mono<SheddingConfigView> getSheddingConfig() {
        SheddingConfig config = loadShedder.getConfig();
        return Mono.just(new SheddingConfigView(
                config.maxInFlight(),
                config.latencyThresholdMs(),
                loadShedder.getEffectiveMaxInFlight(),
                loadShedder.isDegraded()));
    }

    @PutMapping
    public Mono<SheddingConfigView> updateSheddingConfig(@Valid @RequestBody SheddingConfig request) {
        return loadShedder.updateConfig(request)
                .map(updated -> new SheddingConfigView(
                        updated.maxInFlight(),
                        updated.latencyThresholdMs(),
                        loadShedder.getEffectiveMaxInFlight(),
                        loadShedder.isDegraded()));
    }
}
