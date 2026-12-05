import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, PageHeader, Spinner } from "@/shared/components/Feedback";
import { Icon } from "@/shared/components/Icon";
import { useToast } from "@/shared/components/Toast";
import { useAsync } from "@/shared/hooks/useAsync";
import { getErrorMessage } from "@/shared/lib/api";
import { useAuth } from "@/features/auth/hooks/AuthContext";
import { reportService } from "@/features/reports/services/reportService";
import { smartPlannerService } from "../services/smartPlannerService";

const riskStyles = {
  low: "bg-emerald-50 text-emerald-700",
  moderate: "bg-amber-50 text-amber-700",
  high: "bg-orange-50 text-orange-700",
  urgent_review: "bg-red-50 text-red-700",
};
const feelings = [
  { value: "great", label: "Great" },
  { value: "good", label: "Good" },
  { value: "okay", label: "Okay" },
  { value: "not_well", label: "Not well" },
];

export default function SmartPlannerPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const planner = useAsync(() => smartPlannerService.history(), []);
  const reports = useAsync(() => reportService.list(), []);
  const careTeamReports = reports.data?.filter((report) => ["doctor", "nurse"].includes(report.uploader?.role)) ?? [];
  const [preview, setPreview] = useState(null);
  const [reviewedText, setReviewedText] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState("");
  const [analysisId, setAnalysisId] = useState(null);
  const [planId, setPlanId] = useState(null);
  const [analysisKey, setAnalysisKey] = useState(null);
  const [planKey, setPlanKey] = useState(null);
  const [day, setDay] = useState(1);

  useEffect(() => {
    const refreshReports = () => {
      if (document.visibilityState === "visible") void reports.reload();
    };
    window.addEventListener("focus", refreshReports);
    document.addEventListener("visibilitychange", refreshReports);
    return () => {
      window.removeEventListener("focus", refreshReports);
      document.removeEventListener("visibilitychange", refreshReports);
    };
  }, [reports.reload]);

  useEffect(() => {
    if (!analysisId && planner.data?.analyses?.[0]) setAnalysisId(planner.data.analyses[0].id);
    if (!planId && planner.data?.plans?.[0]) setPlanId(planner.data.plans[0].id);
  }, [analysisId, planId, planner.data]);

  const selectedAnalysis = planner.data?.analyses?.find((analysis) => analysis.id === analysisId) ?? planner.data?.analyses?.[0];
  const selectedPlan = planner.data?.plans?.find((plan) => plan.id === planId) ?? planner.data?.plans?.[0];
  const dayTasks = selectedPlan?.tasks?.filter((task) => task.day === day) ?? [];
  const reflection = selectedPlan?.reflections?.find((item) => item.day === day);

  function closePreview() {
    setPreview(null);
    setReviewedText("");
    setConsent(false);
  }

  async function previewReport(reportId) {
    setBusy("preview");
    try {
      const result = await smartPlannerService.preview(reportId);
      setPreview(result);
      setReviewedText(result.text);
      setConsent(false);
      setAnalysisKey(null);
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setBusy("");
    }
  }

  async function analyzeReviewedReport() {
    if (!preview || !consent) return;
    setBusy("analysis");
    const requestKey = analysisKey ?? crypto.randomUUID();
    setAnalysisKey(requestKey);
    try {
      const result = await smartPlannerService.analyze(preview.report.id, reviewedText, preview.fileType, requestKey);
      setAnalysisKey(null);
      setAnalysisId(result.id);
      closePreview();
      await planner.reload();
      setAnalysisId(result.id);
      notify("Report summary is ready. It is not a diagnosis.");
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setBusy("");
    }
  }

  async function createPlan(sourceAnalysis = selectedAnalysis) {
    if (!sourceAnalysis) return;
    setBusy("plan");
    const requestKey = planKey ?? crypto.randomUUID();
    setPlanKey(requestKey);
    try {
      const result = await smartPlannerService.generatePlan(sourceAnalysis.id, requestKey);
      setPlanKey(null);
      setPlanId(result.id);
      setDay(1);
      await planner.reload();
      setPlanId(result.id);
      notify("Your seven-day wellness plan is ready.");
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setBusy("");
    }
  }

  async function toggleTask(task) {
    setBusy(`task-${task.id}`);
    try {
      await smartPlannerService.setTaskCompletion(selectedPlan.id, task.id, !task.completed);
      await planner.reload();
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setBusy("");
    }
  }

  async function saveFeeling(feeling) {
    setBusy("reflection");
    try {
      await smartPlannerService.reflect(selectedPlan.id, day, feeling);
      await planner.reload();
      notify("Daily reflection saved.");
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setBusy("");
    }
  }

  if (!user) return null;

  return (
    <>
      <PageHeader
        title="Smart Planner"
        subtitle="Turn a diagnosis report into a gentle, personalized wellness routine."
      />

      <section className="mb-6 overflow-hidden rounded-3xl bg-gradient-to-br from-navy via-[#174b64] to-brand p-6 text-white shadow-sm sm:p-8">
        <div className="max-w-3xl">
          <span className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
            <Icon name="sparkles" size={15} /> AI-assisted wellness
          </span>
          <h2 className="text-2xl font-extrabold !text-white sm:text-3xl">
            Small steps. A healthier week.
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-white/80">
            Review an extracted report before choosing to share its edited text for an AI summary. Your saved health
            details can personalize a seven-day plan.
          </p>
        </div>
      </section>

      {planner.error && !planner.data ? (
        <ErrorState message={planner.error} onRetry={planner.reload} />
      ) : planner.loading && !planner.data ? (
        <Spinner label="Loading your planner..." />
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <main className="space-y-6">
            <section className="panel p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-navy">Start with a report</h2>
                  <p className="mt-1 text-sm text-muted">Only reports in your own account are available here.</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-outline"
                    disabled={reports.loading}
                    onClick={() => void reports.reload()}
                  >
                    {reports.loading ? "Refreshing..." : "Refresh reports"}
                  </button>
                  <Link to="/reports" className="btn-outline">View reports</Link>
                </div>
              </div>
              {reports.loading && !reports.data ? (
                <Spinner label="Loading your reports..." />
              ) : reports.error ? (
                <div className="mt-4"><ErrorState message={reports.error} onRetry={reports.reload} /></div>
              ) : careTeamReports.length ? (
                <ul className="mt-4 divide-y divide-line">
                  {careTeamReports.map((report) => (
                    <li key={report.id} className="flex flex-wrap items-center gap-3 py-4">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                        <Icon name="file" />
                      </span>
                      <div className="min-w-40 flex-1">
                        <strong className="block text-sm text-navy">{report.title}</strong>
                        <span className="text-xs text-muted">
                          {report.dateLabel} · {report.fileName}
                          {report.fileAvailable === false && " · File unavailable on server"}
                        </span>
                      </div>
                      <button className="btn-outline" disabled={Boolean(busy) || report.fileAvailable === false} onClick={() => void previewReport(report.id)}>
                        {report.fileAvailable === false ? "File unavailable" : busy === "preview" ? "Reading..." : "Review report"}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon="file"
                  title="No care-team reports available"
                  text="Reports uploaded by your doctor or nurse will appear in Diagnosis Reports."
                  action={<Link className="btn-primary mt-2" to="/reports">Open Diagnosis Reports</Link>}
                />
              )}
            </section>

            {selectedAnalysis && (
              <section className="panel p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">Report summary</p>
                    <h2 className="mt-1 text-lg font-bold text-navy">{selectedAnalysis.reportTitle}</h2>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold capitalize ${riskStyles[selectedAnalysis.riskLevel] ?? "bg-slate-100 text-slate-700"}`}>
                    {selectedAnalysis.riskLevel?.replace("_", " ") ?? selectedAnalysis.status}
                  </span>
                </div>
                {selectedAnalysis.status === "processing" ? (
                  <div className="mt-4 rounded-xl bg-brand-soft p-4 text-sm text-brand">
                    Analysis is in progress ({selectedAnalysis.stage}).
                    <button className="ml-2 underline" onClick={() => void planner.reload()}>Refresh status</button>
                  </div>
                ) : selectedAnalysis.status === "failed" ? (
                  <div className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">This analysis did not complete. Preview the report and try again.</div>
                ) : (
                  <>
                    <p className="mt-4 text-sm leading-6 text-slate-700">{selectedAnalysis.summary}</p>
                    <div className="mt-4 rounded-xl bg-slate-50 p-4">
                      <strong className="text-sm text-navy">Risk context</strong>
                      <p className="mt-1 text-sm leading-6 text-slate-600">{selectedAnalysis.riskExplanation}</p>
                    </div>
                    <h3 className="mt-5 text-sm font-bold text-navy">Key observations</h3>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
                      {selectedAnalysis.result?.findings?.map((finding, index) => <li key={`${index}-${finding}`}>{finding}</li>)}
                    </ul>
                    {selectedAnalysis.result?.recommendations?.length > 0 && (
                      <>
                        <h3 className="mt-5 text-sm font-bold text-navy">Wellness suggestions</h3>
                        <ul className="mt-2 grid gap-3 sm:grid-cols-2">
                          {selectedAnalysis.result.recommendations.map((item, index) => (
                            <li key={`${index}-${item.category}`} className="rounded-xl border border-line p-3">
                              <span className="text-xs font-bold capitalize text-brand">{item.category.replaceAll("_", " ")}</span>
                              <p className="mt-1 text-sm text-slate-700">{item.text}</p>
                              <p className="mt-2 text-xs text-muted">{item.safetyNote}</p>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    {selectedAnalysis.result?.clinicianQuestions?.length > 0 && (
                      <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
                        <strong className="text-sm text-amber-900">Questions to discuss with your clinician</strong>
                        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-900">
                          {selectedAnalysis.result.clinicianQuestions.map((question, index) => <li key={`${index}-${question}`}>{question}</li>)}
                        </ul>
                      </div>
                    )}
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                      <p className="max-w-xl text-xs leading-5 text-muted">
                        {selectedAnalysis.result?.safetyNotice} AI-generated information is educational only and is not a diagnosis or a substitute for professional care.
                      </p>
                      <button className="btn-primary" disabled={Boolean(busy)} onClick={() => void createPlan()}>
                        <Icon name="sparkles" size={16} />
                        {busy === "plan" ? "Creating plan..." : "Create 7-day plan"}
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}

            {selectedPlan && (
              <section className="panel overflow-hidden">
                <div className="border-b border-line p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Your wellness plan · Version {selectedPlan.version}</p>
                      <h2 className="mt-1 text-xl font-bold text-navy">{selectedPlan.title}</h2>
                      <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">{selectedPlan.summary}</p>
                    </div>
                    <button
                      className="btn-outline"
                      disabled={Boolean(busy) || !selectedAnalysis}
                      onClick={() => void createPlan(planner.data.analyses.find((analysis) => analysis.id === selectedPlan.analysisId) ?? selectedAnalysis)}
                    >
                      {busy === "plan" ? "Creating..." : "Make a new version"}
                    </button>
                  </div>
                  <div className="mt-5">
                    <div className="mb-2 flex justify-between text-xs font-semibold">
                      <span>Weekly progress</span>
                      <span>{selectedPlan.progress.completedTasks}/{selectedPlan.progress.totalTasks} tasks · {selectedPlan.progress.percentage}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${selectedPlan.progress.percentage}%` }} />
                    </div>
                  </div>
                  <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                    <Icon name="shield" size={16} className="mt-0.5 shrink-0" />
                    {selectedPlan.data?.clinicianReminder ?? "Check with your clinician before changing your health routine."}
                  </p>
                </div>

                <div className="p-5 sm:p-6">
                  <div className="flex gap-2 overflow-x-auto pb-2" aria-label="Choose plan day">
                    {Array.from({ length: 7 }, (_, index) => index + 1).map((number) => (
                      <button
                        key={number}
                        className={`min-w-16 rounded-xl px-3 py-2 text-sm font-semibold ${day === number ? "bg-brand text-white" : "bg-slate-50 text-slate-600 hover:bg-brand-soft"}`}
                        aria-pressed={day === number}
                        onClick={() => setDay(number)}
                      >
                        Day {number}
                      </button>
                    ))}
                  </div>
                  <ul className="mt-3 divide-y divide-line">
                    {dayTasks.map((task) => (
                      <li key={task.id} className="flex items-start gap-3 py-4">
                        <input
                          className="mt-1 h-4 w-4 accent-brand"
                          type="checkbox"
                          checked={task.completed}
                          disabled={Boolean(busy)}
                          aria-label={`Mark ${task.title} ${task.completed ? "incomplete" : "complete"}`}
                          onChange={() => void toggleTask(task)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className={`text-sm ${task.completed ? "text-muted line-through" : "text-navy"}`}>{task.title}</strong>
                            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold capitalize text-brand">{task.category.replaceAll("_", " ")}</span>
                          </div>
                          <p className="mt-1 text-sm leading-5 text-slate-600">{task.description}</p>
                          <p className="mt-2 text-xs text-muted">
                            {task.scheduledTime?.slice(0, 5)}{task.durationMinutes ? ` · ${task.durationMinutes} min` : ""}
                            {" · "}{task.reasoning}
                          </p>
                          <p className="mt-1 text-xs text-amber-700">{task.safetyNote}</p>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-5 rounded-2xl bg-slate-50 p-4">
                    <h3 className="text-sm font-bold text-navy">How are you feeling today?</h3>
                    <p className="mt-1 text-xs text-muted">Your reflection is saved with this plan and can be changed later.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {feelings.map((item) => (
                        <button
                          key={item.value}
                          className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${reflection?.feeling === item.value ? "border-brand bg-brand text-white" : "border-line bg-white text-slate-600 hover:border-brand"}`}
                          disabled={Boolean(busy)}
                          aria-pressed={reflection?.feeling === item.value}
                          onClick={() => void saveFeeling(item.value)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </main>

          <aside className="panel p-5">
            <div className="flex items-center gap-2">
              <Icon name="clock" className="text-brand" />
              <h2 className="text-base font-bold text-navy">Plan history</h2>
            </div>
            {planner.data?.plans?.length ? (
              <ul className="mt-3 space-y-2">
                {planner.data.plans.map((plan) => (
                  <li key={plan.id}>
                    <button
                      className={`w-full rounded-xl border p-3 text-left ${selectedPlan?.id === plan.id ? "border-brand bg-brand-soft" : "border-line hover:border-brand"}`}
                      onClick={() => setPlanId(plan.id)}
                    >
                      <span className="block text-sm font-semibold text-navy">Version {plan.version}</span>
                      <span className="mt-1 block text-xs text-muted">{plan.title}</span>
                      <span className="mt-2 block text-xs text-muted">{plan.progress.percentage}% complete · {plan.progress.reflectedDays}/7 reflections</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm leading-6 text-muted">Create a plan from a reviewed report summary to track your week here.</p>
            )}
            {planner.data?.analyses?.length > 1 && (
              <div className="mt-5 border-t border-line pt-4">
                <label className="field-label">
                  Report summary
                  <select className="input mt-2" value={selectedAnalysis?.id ?? ""} onChange={(event) => setAnalysisId(Number(event.target.value))}>
                    {planner.data.analyses.map((analysis) => (
                      <option key={analysis.id} value={analysis.id}>{analysis.reportTitle} · {new Date(analysis.createdAt).toLocaleDateString()}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="mt-5 rounded-xl border border-line bg-slate-50 p-3 text-xs leading-5 text-muted">
              The planner provides general wellness education. For symptoms, changes to treatment, or urgent concerns, contact a qualified healthcare professional.
            </div>
          </aside>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/60 p-4" role="presentation">
          <section className="max-h-[92vh] w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="planner-preview-title">
            <div className="flex items-start justify-between gap-4 border-b border-line p-5">
              <div>
                <h2 id="planner-preview-title" className="text-lg font-bold text-navy">Review extracted report text</h2>
                <p className="mt-1 text-sm text-muted">{preview.report.title} · {preview.redactionCount} identifier pattern(s) redacted</p>
              </div>
              <button className="btn-outline" disabled={Boolean(busy)} onClick={closePreview}>Close</button>
            </div>
            <div className="max-h-[calc(92vh-150px)] space-y-4 overflow-y-auto p-5">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-5 text-amber-900">
                Review and remove any remaining identifying details below. Automated redaction is limited and may miss information.
              </div>
              <label className="field-label">
                Extracted text (editable)
                <textarea
                  className="input min-h-56 font-mono text-xs leading-5"
                  maxLength={30_000}
                  value={reviewedText}
                  onChange={(event) => setReviewedText(event.target.value)}
                />
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm leading-5 text-slate-700">
                <input className="mt-1 h-4 w-4 accent-brand" type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                <span>
                  I consent to send this reviewed report text to Groq for an AI summary. If I create a plan, my saved health-profile details may also be sent after limited automatic redaction. I understand this is not medical advice.
                </span>
              </label>
              <div className="flex justify-end gap-2">
                <button className="btn-outline" disabled={Boolean(busy)} onClick={closePreview}>Cancel</button>
                <button
                  className="btn-primary"
                  disabled={!consent || reviewedText.trim().length < 20 || Boolean(busy)}
                  onClick={() => void analyzeReviewedReport()}
                >
                  {busy === "analysis" ? "Analyzing..." : "Consent and analyze"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
