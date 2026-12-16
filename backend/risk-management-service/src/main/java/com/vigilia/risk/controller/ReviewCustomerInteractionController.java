package com.vigilia.risk.controller;

import com.vigilia.risk.dto.ApiResponse;
import com.vigilia.risk.entity.ReviewCustomerInteractionEntity;
import com.vigilia.risk.service.ReviewCustomerInteractionService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/risk/customer-interactions")
public class ReviewCustomerInteractionController {
    private final ReviewCustomerInteractionService service;
    public ReviewCustomerInteractionController(ReviewCustomerInteractionService service) { this.service = service; }

    @PostMapping("/cases/{caseId}/confirmation")
    public ApiResponse<ReviewCustomerInteractionEntity> request(@PathVariable UUID caseId, @Valid @RequestBody MessageRequest body, HttpServletRequest req) {
        requireRole(req, "ANALYST", "ADMIN");
        return ApiResponse.of(service.requestConfirmation(caseId, userId(req), body.message));
    }
    @GetMapping("/cases/{caseId}")
    public ApiResponse<List<ReviewCustomerInteractionEntity>> caseItems(@PathVariable UUID caseId, HttpServletRequest req) { requireRole(req, "ANALYST", "ADMIN"); return ApiResponse.of(service.caseItems(caseId)); }
    @GetMapping("/mine")
    public ApiResponse<List<ReviewCustomerInteractionEntity>> mine(HttpServletRequest req) { requireRole(req, "CUSTOMER"); return ApiResponse.of(service.customerItems(userId(req))); }
    @PostMapping("/{id}/response")
    public ApiResponse<ReviewCustomerInteractionEntity> respond(@PathVariable UUID id, @Valid @RequestBody CustomerResponse body, HttpServletRequest req) {
        requireRole(req, "CUSTOMER"); return ApiResponse.of(service.respond(id, userId(req), body.answer, body.message));
    }
    @PostMapping("/reports")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<ReviewCustomerInteractionEntity> report(@Valid @RequestBody ReportRequest body, HttpServletRequest req) {
        requireRole(req, "CUSTOMER"); return ApiResponse.of(service.createReport(userId(req), body.transactionId, body.message));
    }
    @GetMapping("/reports/open")
    public ApiResponse<List<ReviewCustomerInteractionEntity>> openReports(HttpServletRequest req) { requireRole(req, "ANALYST", "ADMIN"); return ApiResponse.of(service.analystItems()); }
    @GetMapping("/reports")
    public ApiResponse<List<ReviewCustomerInteractionEntity>> allReports(HttpServletRequest req) { requireRole(req, "ANALYST", "ADMIN"); return ApiResponse.of(service.analystAllReportItems()); }
    @PostMapping("/reports/{id}/resolve")
    public ApiResponse<ReviewCustomerInteractionEntity> resolve(@PathVariable UUID id, @Valid @RequestBody MessageRequest body, HttpServletRequest req) {
        requireRole(req, "ANALYST", "ADMIN"); return ApiResponse.of(service.resolveReport(id, userId(req), body.message));
    }
    @PostMapping("/reports/{id}/reopen-review")
    public ApiResponse<com.vigilia.risk.entity.ReviewCaseEntity> reopenRejectedReport(@PathVariable UUID id, HttpServletRequest req) {
        requireRole(req, "ANALYST", "ADMIN");
        return ApiResponse.of(service.reopenRejectedReport(id, userId(req)));
    }
    private UUID userId(HttpServletRequest r) { try { return UUID.fromString(r.getHeader("X-User-Id")); } catch (Exception e) { throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authenticated user is required"); } }
    private void requireRole(HttpServletRequest r, String... accepted) { String role = r.getHeader("X-User-Role"); for (String a: accepted) if (a.equalsIgnoreCase(role)) return; throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Insufficient role"); }

    public static class MessageRequest { @NotBlank @Size(min=3,max=1000) public String message; }
    public static class CustomerResponse { @NotBlank public String answer; @Size(max=1000) public String message; }
    public static class ReportRequest { @NotNull public UUID transactionId; @NotBlank @Size(min=5,max=2000) public String message; }
}
