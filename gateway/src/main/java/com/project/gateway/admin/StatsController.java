package com.project.gateway.admin;

import com.project.gateway.model.Priority;
import com.project.gateway.model.SheddingConfig;
import com.project.gateway.service.LoadShedder;
import com.project.gateway.service.StatsService;
import com.project.gateway.service.StatsService.MinuteStats;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/admin")
public class StatsController {

    private final StatsService statsService;
    private final LoadShedder loadShedder;

    public StatsController(StatsService statsService, LoadShedder loadShedder) {
        this.statsService = statsService;
        this.loadShedder = loadShedder;
    }

    public record LiveStatus(
            int inFlight,
            double avgLatencyMs,
            int maxInFlight,
            int effectiveMaxInFlight,
            long latencyThresholdMs,
            boolean degraded,
            boolean redisHealthy,
            int lowLimit,
            int normalLimit,
            int highLimit
    ) {
    }

    @GetMapping("/stats")
    public Mono<List<MinuteStats>> getStats(
            @RequestParam(name = "minutes", defaultValue = "15") int minutes) {
        return statsService.getStats(minutes);
    }

    @GetMapping("/live")
    public Mono<LiveStatus> getLive() {
        SheddingConfig cfg = loadShedder.getConfig();
        return statsService.isRedisHealthy()
                .map(healthy -> new LiveStatus(
                        loadShedder.getInFlight(),
                        Math.round(loadShedder.getAvgLatencyMs() * 100.0) / 100.0,
                        cfg.maxInFlight(),
                        loadShedder.getEffectiveMaxInFlight(),
                        cfg.latencyThresholdMs(),
                        loadShedder.isDegraded(),
                        healthy,
                        loadShedder.limitFor(Priority.LOW),
                        loadShedder.limitFor(Priority.NORMAL),
                        loadShedder.limitFor(Priority.HIGH)));
    }
}
