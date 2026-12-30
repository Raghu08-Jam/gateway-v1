package com.project.gateway.admin;

import com.project.gateway.model.ApiClient;
import com.project.gateway.model.Priority;
import com.project.gateway.service.ApiKeyService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/admin/keys")
public class KeyController {

    private final ApiKeyService apiKeyService;

    public KeyController(ApiKeyService apiKeyService) {
        this.apiKeyService = apiKeyService;
    }

    public record CreateKeyRequest(
            @NotBlank(message = "name is required")
            @Size(max = 80, message = "name must be 80 characters or fewer")
            String name,
            @NotNull(message = "priority is required")
            Priority priority,
            @Min(value = 1, message = "capacity must be at least 1")
            int capacity,
            @DecimalMin(value = "0.0001", message = "refillRate must be greater than zero")
            double refillRate,
            Boolean enabled
    ) {
    }

    public record UpdateKeyRequest(
            @NotBlank(message = "name is required")
            @Size(max = 80, message = "name must be 80 characters or fewer")
            String name,
            @NotNull(message = "priority is required")
            Priority priority,
            @Min(value = 1, message = "capacity must be at least 1")
            int capacity,
            @DecimalMin(value = "0.0001", message = "refillRate must be greater than zero")
            double refillRate,
            @NotNull(message = "enabled is required")
            Boolean enabled
    ) {
    }

    public record CreateKeyResponse(
            String id,
            String name,
            Priority priority,
            int capacity,
            double refillRate,
            boolean enabled,
            String apiKey
    ) {
    }

    @GetMapping
    public Flux<ApiClient> listKeys() {
        return apiKeyService.listClients();
    }

    @PostMapping
    public Mono<ResponseEntity<CreateKeyResponse>> createKey(@Valid @RequestBody CreateKeyRequest request) {
        boolean enabled = request.enabled() == null || request.enabled();
        return apiKeyService.createClient(
                        request.name(),
                        request.priority(),
                        request.capacity(),
                        request.refillRate(),
                        enabled)
                .map(created -> {
                    ApiClient c = created.client();
                    return ResponseEntity.status(HttpStatus.CREATED)
                            .body(new CreateKeyResponse(
                                    c.id(),
                                    c.name(),
                                    c.priority(),
                                    c.capacity(),
                                    c.refillRate(),
                                    c.enabled(),
                                    created.apiKey()));
                });
    }

    @PutMapping("/{id}")
    public Mono<ResponseEntity<ApiClient>> updateKey(
            @PathVariable String id,
            @Valid @RequestBody UpdateKeyRequest request) {
        return apiKeyService.updateClient(
                        id,
                        request.name(),
                        request.priority(),
                        request.capacity(),
                        request.refillRate(),
                        request.enabled())
                .map(maybe -> maybe.map(ResponseEntity::ok)
                        .orElseGet(() -> ResponseEntity.notFound().build()));
    }

    @DeleteMapping("/{id}")
    public Mono<ResponseEntity<Void>> deleteKey(@PathVariable String id) {
        return apiKeyService.deleteClient(id)
                .map(deleted -> deleted
                        ? ResponseEntity.noContent().build()
                        : ResponseEntity.notFound().build());
    }
}
