import assert from "node:assert/strict";
import test from "node:test";

process.env.WELLORA_AI = "hf_test_token";
process.env.HUGGINGFACE_MODEL = "google/gemma-3-27b-it";

const { analyzeReport } = await import("../src/services/smartPlannerAi.js");

test("report analysis uses the configured Hugging Face model and validates its response", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let requestUrl;
  let requestOptions;
  const resultPayload = {
    summary: "The report describes a finding that should be reviewed with a clinician.",
    riskLevel: "moderate",
    riskExplanation: "The report alone cannot establish a diagnosis or treatment need.",
    findings: ["A finding is described in the supplied report."],
    recommendations: [
      { category: "hydration", text: "Drink fluids according to your usual needs.", safetyNote: "Follow any fluid limits from your clinician." },
      { category: "sleep", text: "Keep a consistent bedtime when possible.", safetyNote: "Discuss persistent sleep problems with your clinician." },
    ],
    clinicianQuestions: [],
    safetyNotice: "This summary is educational and is not a diagnosis.",
  };
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(resultPayload) } }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await analyzeReport("Reviewed report findings.");

  assert.equal(requestUrl, "https://router.huggingface.co/v1/chat/completions");
  assert.equal(requestOptions.headers.Authorization, "Bearer hf_test_token");
  const requestBody = JSON.parse(requestOptions.body);
  assert.equal(requestBody.model, "google/gemma-3-27b-it");
  assert.deepEqual(requestBody.response_format, { type: "json_object" });
  assert.match(requestBody.messages[1].content, /Reviewed report findings/);
  assert.deepEqual(result, resultPayload);
});

test("report analysis explains common Hugging Face authentication, billing, and model errors", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });
  console.error = () => {};

  const failures = [
    [401, /token.*Inference Providers permission/i],
    [403, /Gemma license.*token permissions/i],
    [402, /credits or is rate-limited/i],
    [429, /credits or is rate-limited/i],
    [400, /HUGGINGFACE_MODEL and provider support/i],
  ];

  for (const [status, message] of failures) {
    globalThis.fetch = async () => new Response("upstream error", { status });
    await assert.rejects(analyzeReport("Reviewed report findings."), (error) => {
      assert.match(error.message, message);
      return true;
    });
  }
});
