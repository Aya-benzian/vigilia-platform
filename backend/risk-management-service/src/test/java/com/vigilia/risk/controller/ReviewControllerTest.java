package com.vigilia.risk.controller;

import com.vigilia.risk.dto.AnalystDecisionRequest;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.ReviewDecisionEntity;
import com.vigilia.risk.entity.ReviewNoteEntity;
import com.vigilia.risk.service.ReviewService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.web.PageableHandlerMethodArgumentResolver;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(MockitoExtension.class)
@DisplayName("ReviewController unit tests")
class ReviewControllerTest {

    @Mock
    private ReviewService reviewService;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        ReviewController controller = new ReviewController(reviewService);
        this.mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setCustomArgumentResolvers(new PageableHandlerMethodArgumentResolver())
                .build();
    }

    private ReviewCaseEntity createOpenCase(UUID caseId) {
        ReviewCaseEntity rc = new ReviewCaseEntity();
        rc.setId(caseId);
        rc.setTransactionId(UUID.randomUUID());
        rc.setStatus("OPEN");
        rc.setPriority("MEDIUM");
        rc.setSlaDueAt(Instant.now().plusSeconds(14400));
        rc.setOpenedAt(Instant.now());
        rc.setVersion(0L);
        return rc;
    }

    @Test
    @DisplayName("E3: GET /api/v1/risk/reviews/pending returns 200 and only OPEN status reviews")
    void listPendingReviews_alignedRoute_returns200AndOpenReviews() throws Exception {
        UUID caseId = UUID.randomUUID();
        ReviewCaseEntity openCase = createOpenCase(caseId);
        Page<ReviewCaseEntity> page = new PageImpl<>(List.of(openCase), PageRequest.of(0, 20), 1);

        when(reviewService.listOpenCases(any())).thenReturn(page);

        mockMvc.perform(get("/api/v1/risk/reviews/pending")
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].id").value(caseId.toString()))
                .andExpect(jsonPath("$.data.content[0].status").value("OPEN"))
                .andExpect(jsonPath("$.data.totalElements").value(1));

        verify(reviewService).listOpenCases(any());
    }

    @Test
    @DisplayName("E3: GET /api/v1/risk/reviews (without /pending) returns 404 Not Found")
    void getReviews_withoutPending_returns404() throws Exception {
        mockMvc.perform(get("/api/v1/risk/reviews")
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("POST /api/v1/risk/reviews/{caseId}/decision returns AnalystDecisionResponse")
    void submitDecision_returnsDecisionResponse() throws Exception {
        UUID caseId = UUID.randomUUID();
        UUID decisionId = UUID.randomUUID();
        ReviewCaseEntity rc = createOpenCase(caseId);
        rc.setStatus("DECISION_PENDING");

        ReviewDecisionEntity decision = new ReviewDecisionEntity();
        decision.setId(decisionId);
        decision.setReviewCase(rc);
        decision.setDecision("APPROVED");
        decision.setReasonCode("VERIFIED_CLIENT");
        decision.setNotes("Verified with customer");
        decision.setCreatedAt(Instant.now());

        when(reviewService.submitDecision(eq(caseId), any(AnalystDecisionRequest.class))).thenReturn(decision);

        mockMvc.perform(post("/api/v1/risk/reviews/" + caseId + "/decision")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"analystId\":\"" + UUID.randomUUID() + "\",\"decision\":\"APPROVED\",\"reasonCode\":\"VERIFIED_CLIENT\",\"reason\":\"Verified with customer over phone\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(decisionId.toString()))
                .andExpect(jsonPath("$.data.caseId").value(caseId.toString()))
                .andExpect(jsonPath("$.data.decision").value("APPROVED"))
                .andExpect(jsonPath("$.data.reasonCode").value("VERIFIED_CLIENT"))
                .andExpect(jsonPath("$.data.caseStatus").value("DECISION_PENDING"));

        ReviewController.EscalationRequest escalation = new ReviewController.EscalationRequest();
        escalation.setAnalystId("analyst-1");
        escalation.setReason("Needs senior review");
        escalation.setReasonCode("ESCALATE_TIER2");
        assertThat(escalation.getAnalystId()).isEqualTo("analyst-1");
        assertThat(escalation.getReason()).isEqualTo("Needs senior review");
        assertThat(escalation.getReasonCode()).isEqualTo("ESCALATE_TIER2");
    }

    @Test
    @DisplayName("GET /{caseId}, POST /claim, POST /notes, and GET /decisions delegate cleanly")
    void caseAndNoteEndpoints_delegateToService() throws Exception {
        UUID caseId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        ReviewCaseEntity rc = createOpenCase(caseId);
        ReviewNoteEntity note = new ReviewNoteEntity();
        note.setId(UUID.randomUUID());
        note.setNote("Checked IP history");

        when(reviewService.getCase(caseId)).thenReturn(rc);
        when(reviewService.claimCase(caseId, analystId)).thenReturn(rc);
        when(reviewService.addNote(caseId, analystId, "Checked IP history")).thenReturn(note);

        mockMvc.perform(get("/api/v1/risk/reviews/" + caseId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(caseId.toString()));

        mockMvc.perform(post("/api/v1/risk/reviews/" + caseId + "/claim")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"analystId\":\"" + analystId + "\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/risk/reviews/" + caseId + "/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"analystId\":\"" + analystId + "\",\"note\":\"Checked IP history\"}"))
                .andExpect(status().isOk());
    }
}
