import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { env } from "../config/env.js";
import { findUserById } from "../models/users.js";
import {
  completeAnalysis,
  createAnalysis,
  createPlan,
  failAnalysis,
  findAnalysisByKey,
  findPatientReport,
  findPlanByKey,
  getAnalysisForPatient,
  getPlanForPatient,
  listPlannerHistory,
  failStaleAnalyses,
  retryFailedAnalysis,
  saveReflection,
  updateAnalysisStage,
  updateTaskCompletion,
} from "../models/smartPlanner.js";
import { ok } from "../views/index.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { analyzeReport, generateWellnessPlan } from "../services/smartPlannerAi.js";
import { extractReportText, redactReportIdentifiers } from "../services/reportText.js";

const reportIdSchema = z.coerce.number().int().positive();
const analysisIdSchema = z.coerce.number().int().positive();
const planIdSchema = z.coerce.number().int().positive();
const taskIdSchema = z.coerce.number().int().positive();
const consentSchema = z.object({
  consentGiven: z.literal(true),
  idempotencyKey: z.string().uuid(),
  reviewedText: z.string().trim().min(20).max(30_000),
  fileType: z.enum(["application/pdf", "image/png", "image/jpeg"]),
});
const completionSchema = z.object({ completed: z.boolean() });
const reflectionSchema = z.object({ feeling: z.enum(["great", "good", "okay", "not_well"]) });

function storedReportPath(filePath) {
  if (typeof filePath !== "string" || path.basename(filePath) !== filePath) return null;
  const root = path.resolve(env.uploadDir);
  const full = path.resolve(root, filePath);
  return full.startsWith(root + path.sep) ? full : null;
}

function detectMimeType(buffer) {
  if (buffer.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (buffer.length > 4 && buffer[0] === 0x89 && buffer.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  return null;
}

async function reportContent(report) {
  const fullPath = storedReportPath(report.file_path);
  if (!fullPath) throw new ApiError(500, "stored report file path is invalid");

  let buffer;
  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile() || stat.size > env.maxUploadMb * 1024 * 1024) {
      throw new ApiError(413, "the selected report is too large to analyze");
    }
    buffer = await fs.readFile(fullPath);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.code === "ENOENT") throw new ApiError(404, "the selected report file is no longer available");
    throw error;
  }

  const mimeType = detectMimeType(buffer);
  if (!mimeType) throw new ApiError(415, "Smart Planner supports PDF, PNG and JPEG reports");
  return { buffer, mimeType };
}

async function getOwnedReport(patientId, rawReportId) {
  const parsed = reportIdSchema.safeParse(rawReportId);
  if (!parsed.success) throw new ApiError(400, "report id is invalid");
  const report = await findPatientReport(patientId, parsed.data);
  if (!report) throw new ApiError(404, "report not found");
  return report;
}

export const previewReport = asyncHandler(async (req, res) => {
  const report = await getOwnedReport(req.user.id, req.params.reportId);
  const { buffer, mimeType } = await reportContent(report);
  const text = redactReportIdentifiers(await extractReportText(buffer, mimeType));
  return ok(res, {
    report: { id: report.report_id, title: report.report_title, fileName: report.file_name },
    text: text.text,
    fileType: mimeType,
    redactionCount: text.redactionCount,
  });
});

export const analyze = asyncHandler(async (req, res) => {
  const form = consentSchema.safeParse(req.body ?? {});
  if (!form.success) throw new ApiError(400, "review the report preview and confirm consent before continuing");
  const report = await getOwnedReport(req.user.id, req.params.reportId);
  await failStaleAnalyses(req.user.id);
  const existing = await findAnalysisByKey(form.data.idempotencyKey);
  let analysisId;
  if (existing) {
    if (existing.reportId !== report.report_id) throw new ApiError(409, "this request key has already been used");
    if (existing.status !== "failed") return ok(res, existing, existing.status === "processing" ? 202 : 200);
    analysisId = await retryFailedAnalysis(existing.id);
    if (!analysisId) {
      const current = await findAnalysisByKey(form.data.idempotencyKey);
      return ok(res, current, current?.status === "processing" ? 202 : 200);
    }
  } else {
    analysisId = await createAnalysis(
      { ...report, fileType: form.data.fileType },
      form.data.idempotencyKey,
    );
  }
  if (!analysisId) {
    const concurrent = await findAnalysisByKey(form.data.idempotencyKey);
    if (!concurrent || concurrent.reportId !== report.report_id) throw new ApiError(409, "this request key has already been used");
    return ok(res, concurrent, concurrent.status === "processing" ? 202 : 200);
  }
  try {
    const text = redactReportIdentifiers(form.data.reviewedText);
    await updateAnalysisStage(analysisId, "analyzing");
    const result = await analyzeReport(text.text);
    await completeAnalysis(analysisId, result, env.huggingFaceModel);
  } catch (error) {
    await failAnalysis(analysisId);
    console.error("Smart Planner analysis failed:", error.name);
    throw error;
  }

  const completed = await getAnalysisForPatient(analysisId, req.user.id);
  if (!completed) throw new ApiError(404, "report analysis is no longer available");
  return ok(res, completed, 201);
});

export const history = asyncHandler(async (req, res) => {
  return ok(res, await listPlannerHistory(req.user.id));
});

export const generatePlan = asyncHandler(async (req, res) => {
  const analysisId = analysisIdSchema.safeParse(req.params.analysisId);
  const idempotencyKey = z.string().uuid().safeParse(req.body?.idempotencyKey);
  if (!analysisId.success || !idempotencyKey.success) throw new ApiError(400, "analysis id or request key is invalid");

  const analysis = await getAnalysisForPatient(analysisId.data, req.user.id);
  if (!analysis) throw new ApiError(404, "analysis not found");
  if (analysis.status !== "completed" || !analysis.result) {
    throw new ApiError(409, "complete the report analysis before creating a plan");
  }

  const existing = await findPlanByKey(idempotencyKey.data);
  if (existing) {
    if (existing.patient_id !== req.user.id) throw new ApiError(409, "this request key has already been used");
    const plan = await getPlanForPatient(req.user.id, existing.plan_id);
    if (!plan) throw new ApiError(404, "generated plan is no longer available");
    return ok(res, plan);
  }

  const user = await findUserById(req.user.id);
  const profile = user?.healthProfile
    ? Object.fromEntries(
        Object.entries(user.healthProfile).map(([field, value]) => [
          field,
          typeof value === "string" ? redactReportIdentifiers(value, { requireReadable: false }).text : value,
        ]),
      )
    : null;
  const result = await generateWellnessPlan(analysis.result, profile);
  const planId = await createPlan(req.user.id, analysis.id, idempotencyKey.data, result);
  const plan = await getPlanForPatient(req.user.id, planId);
  if (!plan) throw new ApiError(404, "generated plan is no longer available");
  return ok(res, plan, 201);
});

export const setTaskCompletion = asyncHandler(async (req, res) => {
  const planId = planIdSchema.safeParse(req.params.planId);
  const taskId = taskIdSchema.safeParse(req.params.taskId);
  const form = completionSchema.safeParse(req.body ?? {});
  if (!planId.success || !taskId.success || !form.success) throw new ApiError(400, "task completion request is invalid");

  const task = await updateTaskCompletion(req.user.id, planId.data, taskId.data, form.data.completed);
  if (!task) throw new ApiError(404, "task not found");
  return ok(res, { id: task.task_id, completed: task.is_completed });
});

export const reflect = asyncHandler(async (req, res) => {
  const planId = planIdSchema.safeParse(req.params.planId);
  const day = z.coerce.number().int().min(1).max(7).safeParse(req.params.day);
  const form = reflectionSchema.safeParse(req.body ?? {});
  if (!planId.success || !day.success || !form.success) throw new ApiError(400, "daily reflection is invalid");

  const reflection = await saveReflection(req.user.id, planId.data, day.data, form.data.feeling);
  if (!reflection) throw new ApiError(404, "plan not found");
  return ok(res, { day: reflection.day_number, feeling: reflection.feeling, updatedAt: reflection.updated_at });
});
