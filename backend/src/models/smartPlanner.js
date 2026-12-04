import { exec, query, transaction } from "../config/database.js";
import { ApiError } from "../utils/ApiError.js";

const ANALYSIS_SELECT = `
  SELECT aa.analysis_id, aa.report_id, aa.analysis_status, aa.analysis_stage,
         aa.report_summary, aa.preliminary_risk_level, aa.risk_explanation,
         aa.requires_clinician_review, aa.ai_model_version, aa.analysis_data,
         aa.consented_at, aa.uploaded_at, aa.completed_at, aa.idempotency_key,
         r.report_title, r.file_name, a.patient_id
    FROM ai_analyses aa
    JOIN reports r ON r.report_id = aa.report_id
    JOIN appointments a ON a.appointment_id = r.appointment_id`;

const PLAN_SELECT = `
  SELECT p.plan_id, p.patient_id, p.analysis_id, p.plan_type, p.plan_title,
         p.plan_content, p.plan_data, p.plan_version, p.status, p.generated_at,
         a.report_id, r.report_title
    FROM ai_plans p
    LEFT JOIN ai_analyses a ON a.analysis_id = p.analysis_id
    LEFT JOIN reports r ON r.report_id = a.report_id`;

function mapAnalysis(row) {
  return {
    id: row.analysis_id,
    reportId: row.report_id,
    reportTitle: row.report_title,
    fileName: row.file_name,
    status: row.analysis_status.toLowerCase(),
    stage: row.analysis_stage,
    summary: row.report_summary,
    riskLevel: row.preliminary_risk_level?.toLowerCase() ?? null,
    riskExplanation: row.risk_explanation,
    requiresClinicianReview: row.requires_clinician_review,
    model: row.ai_model_version,
    result: row.analysis_data,
    consentedAt: row.consented_at,
    createdAt: row.uploaded_at,
    completedAt: row.completed_at,
  };
}

function mapTask(row) {
  return {
    id: row.task_id,
    day: row.day_number,
    order: row.task_order,
    category: row.category,
    title: row.title,
    description: row.description,
    scheduledTime: row.scheduled_time,
    durationMinutes: row.duration_minutes,
    reasoning: row.reasoning,
    safetyNote: row.safety_note,
    completed: row.is_completed,
  };
}

function mapPlan(plan, tasks, reflections) {
  const planTasks = tasks.map(mapTask);
  const planReflections = reflections.map((reflection) => ({
    day: reflection.day_number,
    feeling: reflection.feeling,
    updatedAt: reflection.updated_at,
  }));
  const completed = planTasks.filter((task) => task.completed).length;
  return {
    id: plan.plan_id,
    analysisId: plan.analysis_id,
    reportId: plan.report_id,
    reportTitle: plan.report_title,
    title: plan.plan_title,
    summary: plan.plan_content,
    data: plan.plan_data,
    version: plan.plan_version,
    status: plan.status,
    generatedAt: plan.generated_at,
    tasks: planTasks,
    reflections: planReflections,
    progress: {
      completedTasks: completed,
      totalTasks: planTasks.length,
      percentage: planTasks.length ? Math.round((completed / planTasks.length) * 100) : 0,
      reflectedDays: planReflections.length,
    },
  };
}

export async function findPatientReport(patientId, reportId) {
  const rows = await query(
    `SELECT r.report_id, r.report_title, r.file_name, r.file_path, r.uploaded_at,
            a.patient_id
       FROM reports r
       JOIN appointments a ON a.appointment_id = r.appointment_id
       JOIN users provider ON provider.user_id = a.provider_id
      WHERE r.report_id = $1 AND a.patient_id = $2 AND provider.role IN ('DOCTOR', 'NURSE')
      LIMIT 1`,
    [reportId, patientId],
  );
  return rows[0] ?? null;
}

export async function findAnalysisByKey(key) {
  const rows = await query(`${ANALYSIS_SELECT} WHERE aa.idempotency_key = $1 LIMIT 1`, [key]);
  return rows[0] ? mapAnalysis(rows[0]) : null;
}

export async function failStaleAnalyses(patientId) {
  await exec(
    `UPDATE ai_analyses aa
        SET analysis_status = 'FAILED', analysis_stage = 'failed', updated_at = NOW()
       FROM reports r
       JOIN appointments a ON a.appointment_id = r.appointment_id
      WHERE aa.report_id = r.report_id
        AND a.patient_id = $1
        AND aa.analysis_status = 'PROCESSING'
        AND aa.updated_at < NOW() - INTERVAL '10 minutes'`,
    [patientId],
  );
}

export async function createAnalysis(report, key) {
  const { rows } = await exec(
    `INSERT INTO ai_analyses
       (report_id, file_name, file_path, file_type, analysis_status, analysis_stage, consented_at, idempotency_key, uploaded_at, updated_at)
     VALUES ($1, $2, $3, $4, 'PROCESSING', 'analyzing', NOW(), $5, NOW(), NOW())
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING analysis_id`,
    [report.report_id, report.file_name, report.file_path, report.fileType, key],
  );
  return rows[0]?.analysis_id ?? null;
}

export async function retryFailedAnalysis(analysisId) {
  const { rows } = await exec(
    `UPDATE ai_analyses
        SET analysis_status = 'PROCESSING',
            analysis_stage = 'analyzing',
            report_summary = NULL,
            preliminary_risk_level = NULL,
            risk_explanation = NULL,
            analysis_data = NULL,
            completed_at = NULL,
            updated_at = NOW()
      WHERE analysis_id = $1 AND analysis_status = 'FAILED'
      RETURNING analysis_id`,
    [analysisId],
  );
  return rows[0]?.analysis_id ?? null;
}

export async function getAnalysisForPatient(analysisId, patientId) {
  const rows = await query(
    `${ANALYSIS_SELECT} WHERE aa.analysis_id = $1 AND a.patient_id = $2 LIMIT 1`,
    [analysisId, patientId],
  );
  return rows[0] ? mapAnalysis(rows[0]) : null;
}

export async function updateAnalysisStage(analysisId, stage) {
  await exec("UPDATE ai_analyses SET analysis_stage = $2, updated_at = NOW() WHERE analysis_id = $1", [analysisId, stage]);
}

export async function completeAnalysis(analysisId, result, model) {
  return transaction(async (db) => {
    const updated = await exec(
      `UPDATE ai_analyses
          SET analysis_status = 'COMPLETED',
              analysis_stage = 'completed',
              report_summary = $2,
              preliminary_risk_level = $3::ai_risk_level,
              risk_explanation = $4,
              requires_clinician_review = TRUE,
              ai_model_version = $5,
              analysis_data = $6::jsonb,
              completed_at = NOW(),
              updated_at = NOW()
        WHERE analysis_id = $1
        RETURNING analysis_id`,
      [analysisId, result.summary, result.riskLevel.toUpperCase(), result.riskExplanation, model, JSON.stringify(result)],
      db,
    );
    if (!updated.rowCount) throw new ApiError(404, "analysis not found");

    await exec("DELETE FROM ai_recommendations WHERE analysis_id = $1", [analysisId], db);
    for (const recommendation of result.recommendations) {
      await exec(
        `INSERT INTO ai_recommendations (analysis_id, recommendation_type, recommendation_text, safety_notes)
         VALUES ($1, $2::ai_recommendation_type, $3, $4)`,
        [analysisId, recommendationType(recommendation.category), recommendation.text, recommendation.safetyNote],
        db,
      );
    }
  });
}

function recommendationType(category) {
  if (category === "nutrition" || category === "hydration") return "DIETARY";
  if (category === "physical_activity") return "EXERCISE";
  return "MEDITATION";
}

export async function failAnalysis(analysisId) {
  await exec(
    `UPDATE ai_analyses
        SET analysis_status = 'FAILED', analysis_stage = 'failed', updated_at = NOW()
      WHERE analysis_id = $1`,
    [analysisId],
  );
}

export async function findPlanByKey(key) {
  const rows = await query(`${PLAN_SELECT} WHERE p.idempotency_key = $1 LIMIT 1`, [key]);
  return rows[0] ?? null;
}

export async function getPlanForPatient(patientId, planId) {
  const rows = await query(`${PLAN_SELECT} WHERE p.patient_id = $1 AND p.plan_id = $2 LIMIT 1`, [patientId, planId]);
  if (!rows.length) return null;
  const [tasks, reflections] = await Promise.all([
    query("SELECT * FROM wellness_plan_tasks WHERE plan_id = $1 ORDER BY day_number, task_order", [planId]),
    query("SELECT * FROM wellness_daily_reflections WHERE plan_id = $1 ORDER BY day_number", [planId]),
  ]);
  return mapPlan(rows[0], tasks, reflections);
}

export async function createPlan(patientId, analysisId, key, result) {
  return transaction(async (db) => {
    const patient = await query("SELECT user_id FROM patients WHERE user_id = $1 FOR UPDATE", [patientId], db);
    if (!patient.length) throw new ApiError(404, "patient profile not found");

    const existing = await query(`${PLAN_SELECT} WHERE p.idempotency_key = $1 LIMIT 1`, [key], db);
    if (existing.length) {
      if (existing[0].patient_id !== patientId) throw new ApiError(409, "this request key has already been used");
      return existing[0].plan_id;
    }

    const versions = await query("SELECT COALESCE(MAX(plan_version), 0) AS version FROM ai_plans WHERE patient_id = $1", [patientId], db);
    const version = Number(versions[0].version) + 1;
    const { rows } = await exec(
      `INSERT INTO ai_plans
         (patient_id, analysis_id, plan_type, plan_title, plan_content, plan_data, plan_version, idempotency_key, generated_at, updated_at)
       VALUES ($1, $2, 'WELLNESS', $3, $4, $5::jsonb, $6, $7, NOW(), NOW())
       RETURNING plan_id`,
      [patientId, analysisId, result.title, result.summary, JSON.stringify(result), version, key],
      db,
    );
    const planId = rows[0].plan_id;

    for (const task of result.tasks) {
      await exec(
        `INSERT INTO wellness_plan_tasks
           (plan_id, day_number, task_order, category, title, description, scheduled_time, duration_minutes, reasoning, safety_note)
         VALUES ($1, $2, $3, $4, $5, $6, $7::time, $8, $9, $10)`,
        [planId, task.day, task.order, task.category, task.title, task.description, task.scheduledTime, task.durationMinutes, task.reasoning, task.safetyNote],
        db,
      );
    }
    return planId;
  });
}

export async function listPlannerHistory(patientId) {
  await failStaleAnalyses(patientId);
  const [analyses, plans] = await Promise.all([
    query(`${ANALYSIS_SELECT} WHERE a.patient_id = $1 ORDER BY aa.uploaded_at DESC, aa.analysis_id DESC LIMIT 50`, [patientId]),
    query(`${PLAN_SELECT} WHERE p.patient_id = $1 ORDER BY p.generated_at DESC, p.plan_id DESC LIMIT 50`, [patientId]),
  ]);
  const planIds = plans.map((plan) => plan.plan_id);
  const [tasks, reflections] = planIds.length
    ? await Promise.all([
        query("SELECT * FROM wellness_plan_tasks WHERE plan_id = ANY($1::bigint[]) ORDER BY day_number, task_order", [planIds]),
        query("SELECT * FROM wellness_daily_reflections WHERE plan_id = ANY($1::bigint[]) ORDER BY day_number", [planIds]),
      ])
    : [[], []];

  return {
    analyses: analyses.map(mapAnalysis),
    plans: plans.map((plan) =>
      mapPlan(
        plan,
        tasks.filter((task) => task.plan_id === plan.plan_id),
        reflections.filter((reflection) => reflection.plan_id === plan.plan_id),
      ),
    ),
  };
}

export async function updateTaskCompletion(patientId, planId, taskId, completed) {
  const { rows } = await exec(
    `UPDATE wellness_plan_tasks t
        SET is_completed = $4, updated_at = NOW()
       FROM ai_plans p
      WHERE t.plan_id = p.plan_id
        AND p.patient_id = $1 AND p.plan_id = $2 AND t.task_id = $3
      RETURNING t.task_id, t.is_completed`,
    [patientId, planId, taskId, completed],
  );
  return rows[0] ?? null;
}

export async function saveReflection(patientId, planId, day, feeling) {
  const { rows } = await exec(
    `INSERT INTO wellness_daily_reflections (plan_id, day_number, feeling)
     SELECT p.plan_id, $3, $4
       FROM ai_plans p
      WHERE p.plan_id = $1 AND p.patient_id = $2
     ON CONFLICT (plan_id, day_number)
     DO UPDATE SET feeling = EXCLUDED.feeling, updated_at = NOW()
     RETURNING day_number, feeling, updated_at`,
    [planId, patientId, day, feeling],
  );
  return rows[0] ?? null;
}
