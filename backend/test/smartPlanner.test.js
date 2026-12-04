import assert from "node:assert/strict";
import test from "node:test";
import { redactReportIdentifiers } from "../src/services/reportText.js";
import { reportAnalysisSchema, wellnessPlanSchema } from "../src/services/smartPlannerAi.js";

test("report preview redacts common labeled identifiers while retaining clinical text", () => {
  const { text, redactionCount } = redactReportIdentifiers(
    "Patient Name: Alex Example\nEmail: alex@example.test\nMRN: 123456789\nFindings: mild inflammation noted.",
  );

  assert.equal(redactionCount, 3);
  assert.match(text, /Patient Name: \[REDACTED\]/);
  assert.match(text, /Findings: mild inflammation noted/);
  assert.doesNotMatch(text, /alex@example\.test|123456789/);
});

test("report analysis requires a bounded, non-diagnostic result shape", () => {
  const result = reportAnalysisSchema.safeParse({
    summary: "The report notes a finding that should be reviewed with a clinician.",
    riskLevel: "moderate",
    riskExplanation: "The report alone cannot establish a diagnosis or treatment need.",
    findings: ["A finding is described in the supplied report."],
    recommendations: [
      { category: "hydration", text: "Drink fluids according to your usual needs.", safetyNote: "Follow any fluid limits from your clinician." },
      { category: "sleep", text: "Keep a consistent bedtime when possible.", safetyNote: "Discuss persistent sleep problems with your clinician." },
    ],
    clinicianQuestions: [],
    safetyNotice: "This summary is educational and is not a diagnosis.",
  });

  assert.equal(result.success, true);
});

test("wellness plan schema requires exactly three ordered tasks on each of seven days", () => {
  const tasks = Array.from({ length: 21 }, (_, index) => {
    const day = Math.floor(index / 3) + 1;
    return {
      day,
      order: (index % 3) + 1,
      category: "mental_wellness",
      title: `Pause ${day}-${(index % 3) + 1}`,
      description: "Take a comfortable moment for a calm breathing break.",
      scheduledTime: "09:00",
      durationMinutes: 5,
      reasoning: "A brief pause may support a steady daily routine.",
      safetyNote: "Stop if you feel uncomfortable and choose a different activity.",
    };
  });
  const validPlan = {
    title: "A gentle seven-day routine",
    summary: "A flexible set of small steps to support everyday wellbeing.",
    clinicianReminder: "Check with your clinician before changing your health routine.",
    tasks,
  };

  assert.equal(wellnessPlanSchema.safeParse(validPlan).success, true);
  assert.equal(wellnessPlanSchema.safeParse({ ...validPlan, tasks: tasks.slice(0, 20) }).success, false);
  assert.equal(wellnessPlanSchema.safeParse({
    ...validPlan,
    tasks: tasks.map((task, index) => index === 1 ? { ...task, order: 1 } : task),
  }).success, false);
});
