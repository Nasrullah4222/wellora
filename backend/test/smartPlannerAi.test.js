import assert from "node:assert/strict";
import test from "node:test";

process.env.WELLORA_API = "test-groq-api-key";
process.env.WELLORA_MODEL = "openai/gpt-oss-120b";

const { analyzeReport, generateWellnessPlan } = await import("../src/services/smartPlannerAi.js");

test("report analysis calls Groq with the configured model and validates its response", async (t) => {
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
      choices: [{ message: { role: "assistant", content: JSON.stringify(resultPayload) } }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await analyzeReport("Reviewed report findings.");

  assert.equal(requestUrl, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(requestOptions.headers.Authorization, "Bearer test-groq-api-key");
  const requestBody = JSON.parse(requestOptions.body);
  assert.equal(requestBody.model, "openai/gpt-oss-120b");
  assert.equal(requestBody.max_completion_tokens, 2200);
  assert.deepEqual(requestBody.response_format, { type: "json_object" });
  assert.match(requestBody.messages[0].content, /not a clinician/);
  assert.match(requestBody.messages[1].content, /Reviewed report findings/);
  assert.deepEqual(result, resultPayload);
});

test("wellness plan generation uses the same Groq model with the plan token limit", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const tasks = Array.from({ length: 21 }, (_, index) => {
    const day = Math.floor(index / 3) + 1;
    const order = (index % 3) + 1;
    return {
      day,
      order,
      category: "mental_wellness",
      title: `Pause ${day}-${order}`,
      description: "Take a comfortable moment for a calm breathing break.",
      scheduledTime: "09:00",
      durationMinutes: 5,
      reasoning: "A brief pause can support an everyday wellness routine.",
      safetyNote: "Stop if you feel uncomfortable and choose another activity.",
    };
  });
  const planPayload = {
    title: "A gentle seven-day routine",
    summary: "Small flexible steps to support everyday wellbeing throughout the week.",
    clinicianReminder: "Check with your clinician before changing your health routine.",
    tasks,
  };
  let requestUrl;
  let requestOptions;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: JSON.stringify(planPayload) } }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await generateWellnessPlan({
    summary: "The report describes a finding for clinician review.",
    riskLevel: "low",
    riskExplanation: "The report alone cannot establish a diagnosis.",
    findings: ["A finding is described in the supplied report."],
    recommendations: [],
    safetyNotice: "This summary is educational and is not a diagnosis.",
  }, {
    activityLevel: "light",
    fitnessGoals: "Gentle movement",
  });

  assert.equal(requestUrl, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(requestOptions.headers.Authorization, "Bearer test-groq-api-key");
  const requestBody = JSON.parse(requestOptions.body);
  assert.equal(requestBody.model, "openai/gpt-oss-120b");
  assert.equal(requestBody.max_completion_tokens, 5500);
  assert.deepEqual(requestBody.response_format, { type: "json_object" });
  assert.match(requestBody.messages[1].content, /Gentle movement/);
  assert.deepEqual(result, planPayload);
});

test("report analysis explains Groq authentication, billing, quota, and model errors", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });
  console.error = () => {};

  const failures = [
    [401, /valid Groq API key/i],
    [402, /credits or billing/i],
    [403, /Groq denied this request/i],
    [429, /usage limit was reached/i],
    [400, /Check WELLORA_MODEL/i],
    [404, /Check WELLORA_MODEL/i],
    [413, /input limit/i],
    [503, /Groq is temporarily unavailable/i],
  ];

  for (const [status, message] of failures) {
    globalThis.fetch = async () => new Response("upstream error", { status });
    await assert.rejects(analyzeReport("Reviewed report findings."), (error) => {
      assert.match(error.message, message);
      return true;
    });
  }
});
