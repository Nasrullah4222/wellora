import { api, unwrap } from "@/shared/lib/api";

const LONG_REQUEST = { timeout: 180_000 };

export const smartPlannerService = {
  history: () => unwrap(api.get("/smart-planner")),
  preview: (reportId) =>
    unwrap(api.post(`/smart-planner/reports/${reportId}/preview`, {}, LONG_REQUEST)),
  analyze: (reportId, reviewedText, fileType, idempotencyKey) =>
    unwrap(
      api.post(
        `/smart-planner/reports/${reportId}/analyze`,
        { consentGiven: true, reviewedText, fileType, idempotencyKey },
        LONG_REQUEST,
      ),
    ),
  generatePlan: (analysisId, idempotencyKey) =>
    unwrap(
      api.post(
        `/smart-planner/analyses/${analysisId}/plans`,
        { idempotencyKey },
        LONG_REQUEST,
      ),
    ),
  setTaskCompletion: (planId, taskId, completed) =>
    unwrap(api.patch(`/smart-planner/plans/${planId}/tasks/${taskId}`, { completed })),
  reflect: (planId, day, feeling) =>
    unwrap(api.put(`/smart-planner/plans/${planId}/reflections/${day}`, { feeling })),
};
