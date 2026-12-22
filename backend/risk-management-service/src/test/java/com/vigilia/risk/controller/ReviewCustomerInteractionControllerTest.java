package com.vigilia.risk.controller;

import com.vigilia.risk.entity.ReviewCustomerInteractionEntity;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.service.ReviewCustomerInteractionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(MockitoExtension.class)
class ReviewCustomerInteractionControllerTest {

    @Mock
    private ReviewCustomerInteractionService service;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(new ReviewCustomerInteractionController(service)).build();
    }

    @Test
    void analystEndpoints_enforceRoleAndDelegateToService() throws Exception {
        UUID caseId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        UUID reportId = UUID.randomUUID();

        ReviewCustomerInteractionEntity entity = new ReviewCustomerInteractionEntity();
        entity.setCaseId(caseId);
        entity.setStatus("AWAITING_CUSTOMER");

        when(service.requestConfirmation(caseId, analystId, "Confirm transfer")).thenReturn(entity);
        when(service.caseItems(caseId)).thenReturn(List.of(entity));
        when(service.analystItems()).thenReturn(List.of(entity));
        when(service.analystAllReportItems()).thenReturn(List.of(entity));
        when(service.reopenRejectedReport(reportId, analystId)).thenReturn(new ReviewCaseEntity());
        when(service.resolveReport(reportId, analystId, "Resolved cleanly")).thenReturn(entity);

        mockMvc.perform(post("/api/v1/risk/customer-interactions/cases/" + caseId + "/confirmation")
                        .header("X-User-Id", analystId.toString())
                        .header("X-User-Role", "ANALYST")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Confirm transfer\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("AWAITING_CUSTOMER"));

        mockMvc.perform(get("/api/v1/risk/customer-interactions/cases/" + caseId)
                        .header("X-User-Role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].status").value("AWAITING_CUSTOMER"));

        mockMvc.perform(get("/api/v1/risk/customer-interactions/reports/open")
                        .header("X-User-Role", "ANALYST"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].status").value("AWAITING_CUSTOMER"));

        mockMvc.perform(get("/api/v1/risk/customer-interactions/reports")
                        .header("X-User-Role", "ADMIN"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/risk/customer-interactions/reports/" + reportId + "/resolve")
                        .header("X-User-Id", analystId.toString())
                        .header("X-User-Role", "ANALYST")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Resolved cleanly\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/risk/customer-interactions/reports/" + reportId + "/reopen-review")
                        .header("X-User-Id", analystId.toString())
                        .header("X-User-Role", "ANALYST"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/risk/customer-interactions/reports/open")
                        .header("X-User-Role", "CUSTOMER"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/risk/customer-interactions/cases/" + caseId + "/confirmation")
                        .header("X-User-Id", "not-a-uuid")
                        .header("X-User-Role", "ANALYST")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Confirm transfer\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void customerEndpoints_enforceRoleAndDelegateToService() throws Exception {
        UUID customerId = UUID.randomUUID();
        UUID interactionId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();

        ReviewCustomerInteractionEntity entity = new ReviewCustomerInteractionEntity();
        entity.setTransactionId(transactionId);
        entity.setStatus("ANSWERED");

        when(service.customerItems(customerId)).thenReturn(List.of(entity));
        when(service.respond(interactionId, customerId, "CONFIRMED", "Yes")).thenReturn(entity);
        when(service.createReport(eq(customerId), eq(transactionId), eq("Suspicious charge"))).thenReturn(entity);

        mockMvc.perform(get("/api/v1/risk/customer-interactions/mine")
                        .header("X-User-Id", customerId.toString())
                        .header("X-User-Role", "CUSTOMER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].status").value("ANSWERED"));

        mockMvc.perform(post("/api/v1/risk/customer-interactions/" + interactionId + "/response")
                        .header("X-User-Id", customerId.toString())
                        .header("X-User-Role", "CUSTOMER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"answer\":\"CONFIRMED\",\"message\":\"Yes\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/risk/customer-interactions/reports")
                        .header("X-User-Id", customerId.toString())
                        .header("X-User-Role", "CUSTOMER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"transactionId\":\"" + transactionId + "\",\"message\":\"Suspicious charge\"}"))
                .andExpect(status().isCreated());

        mockMvc.perform(get("/api/v1/risk/customer-interactions/mine")
                        .header("X-User-Id", customerId.toString())
                        .header("X-User-Role", "ANALYST"))
                .andExpect(status().isForbidden());
    }
}

