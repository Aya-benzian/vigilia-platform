package com.vigilia.risk.controller;

import com.vigilia.risk.dto.AnalystOverviewResponse;
import com.vigilia.risk.dto.ApiResponse;
import com.vigilia.risk.dto.ReviewDecisionHistoryItem;
import com.vigilia.risk.service.AnalystOverviewService;
import com.vigilia.risk.service.ReviewService;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * REST controller providing real-time aggregated analyst overview telemetry
 * and historical review decisions.
 */
@RestController
@RequestMapping("/api/v1/risk/reviews")
@CrossOrigin(origins = {"http://localhost:8087", "http://127.0.0.1:8087", "http://localhost:5173", "http://localhost:3000", "*"})
public class AnalystOverviewController {

    private final AnalystOverviewService overviewService;
    private final ReviewService reviewService;

    public AnalystOverviewController(AnalystOverviewService overviewService, ReviewService reviewService) {
        this.overviewService = overviewService;
        this.reviewService = reviewService;
    }

    @GetMapping("/overview")
    public ResponseEntity<ApiResponse<AnalystOverviewResponse>> getOverview(
            @RequestParam(value = "days", defaultValue = "7") int days,
            @RequestHeader(value = "X-User-Id", required = false) String userIdHeader) {
        UUID analystId = parseUuidOrNull(userIdHeader);
        AnalystOverviewResponse overview = overviewService.getOverview(days, analystId);
        return ResponseEntity.ok(ApiResponse.of(overview));
    }

    @GetMapping("/decisions")
    public ResponseEntity<ApiResponse<Page<ReviewDecisionHistoryItem>>> listDecisions(
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable) {
        Page<ReviewDecisionHistoryItem> page = reviewService.listDecisionHistory(pageable);
        return ResponseEntity.ok(ApiResponse.of(page));
    }

    private UUID parseUuidOrNull(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw.trim());
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }
}

