import assert from "node:assert/strict";
import test from "node:test";

process.env.GEMINI_API = "test-gemini-api-key";
process.env.GEMINI_MODEL = "gemini-3.8-flash";

const { analyzeReport } = await import("../src/services/smartPlannerAi.js");

test("report analysis calls the configured Gemini model and validates its response", async (t) => {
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
      candidates: [{ content: { parts: [
        { text: "Internal reasoning should not reach the application.", thought: true },
        { text: JSON.stringify(resultPayload) },
      ] } }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await analyzeReport("Reviewed report findings.");

  assert.equal(requestUrl, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
  assert.equal(requestOptions.headers["x-goog-api-key"], "test-gemini-api-key");
  const requestBody = JSON.parse(requestOptions.body);
  assert.equal(requestBody.generationConfig.maxOutputTokens, 2200);
  assert.equal(requestBody.generationConfig.responseMimeType, "application/json");
  assert.match(requestBody.systemInstruction.parts[0].text, /not a clinician/);
  assert.match(requestBody.contents[0].parts[0].text, /Reviewed report findings/);
  assert.deepEqual(result, resultPayload);
});

test("report analysis explains common Gemini authentication, quota, and model errors", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });
  console.error = () => {};

  const failures = [
    [401, { message: "Unauthorized" }, /Gemini rejected the configured API key/i],
    [403, { status: "PERMISSION_DENIED", message: "Your project has been denied access." }, /project access status in AI Studio/i],
    [403, { status: "PERMISSION_DENIED", message: "Your API key was reported as leaked." }, /Create a new key in AI Studio/i],
    [403, { status: "PERMISSION_DENIED", message: "Generative Language API has not been used in project before or it is disabled." }, /Enable it in Google Cloud/i],
    [403, { status: "PERMISSION_DENIED", message: "Payment needed: billing account required." }, /needs billing attention/i],
    [429, { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" }, /Gemini API quota or rate limit/i],
    [400, { message: "API key not valid" }, /without a Bearer or Token prefix/i],
    [404, { message: "Model not found" }, /Check GEMINI_API and GEMINI_MODEL/i],
  ];

  for (const [status, upstreamError, message] of failures) {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: upstreamError }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
    await assert.rejects(analyzeReport("Reviewed report findings."), (error) => {
      assert.match(error.message, message);
      return true;
    });
  }
});
