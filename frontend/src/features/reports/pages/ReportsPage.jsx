/*
 * @feature: Diagnosis Reports Page
 * @description: Patients view and download their documents; nurses/doctors see
 *               reports of patients they care for and can upload new ones.
 */
import { useState } from "react";
import { EmptyState, ErrorState, PageHeader, Spinner } from "@/shared/components/Feedback";
import { Icon } from "@/shared/components/Icon";
import { useToast } from "@/shared/components/Toast";
import { useAsync } from "@/shared/hooks/useAsync";
import { getErrorMessage } from "@/shared/lib/api";
import { fileSize } from "@/shared/lib/format";
import { useAuth } from "@/features/auth/hooks/AuthContext";
import { UploadReportModal } from "../components/UploadReportModal";
import { reportService } from "../services/reportService";
export default function ReportsPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const { data, loading, error, reload } = useAsync(() => reportService.list(), []);
  const [uploading, setUploading] = useState(false);
  const [deletingReportId, setDeletingReportId] = useState(null);
  if (!user) return null;
  const isPro = user.role !== "patient";
  const canDeleteReports = user.role === "doctor";

  async function deleteReport(report) {
    const confirmed = window.confirm(
      `Permanently delete "${report.title}"? Its Smart Planner analyses and plans will also be deleted.`,
    );
    if (!confirmed) return;

    setDeletingReportId(report.id);
    try {
      await reportService.remove(report.id);
      await reload();
      notify("Report deleted");
    } catch (e) {
      await reload();
      notify(getErrorMessage(e), "error");
    } finally {
      setDeletingReportId(null);
    }
  }

  return (
    <>
      <PageHeader
        title={isPro ? "Patient diagnosis reports" : "Your diagnosis reports"}
        subtitle="Encrypted in transit and available only to authorized care providers."
        action={
          isPro ? (
            <button className="btn-primary" onClick={() => setUploading(true)}>
              <Icon name="upload" size={17} /> Upload diagnosis report
            </button>
          ) : undefined
        }
      />

      <div className="panel overflow-hidden">
        {loading && !data ? (
          <Spinner />
        ) : error ? (
          <div className="p-6">
            <ErrorState message={error} onRetry={reload} />
          </div>
        ) : data && data.length > 0 ? (
          <ul className="divide-y divide-line">
            {data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Icon name="file" />
                </span>
                <div className="min-w-48 flex-1">
                  <strong className="block text-sm text-navy">{r.title}</strong>
                  <span className="text-xs text-muted">
                    {isPro ? `Patient: ${r.patient.fullName}` : `Uploaded by ${r.uploader.fullName}`} · {r.dateLabel} ·{" "}
                    {r.fileAvailable === false ? "File unavailable" : fileSize(r.fileSize)}
                  </span>
                </div>
                <button
                  className="btn-outline"
                  disabled={r.fileAvailable === false || deletingReportId !== null}
                  onClick={() => reportService.download(r).catch((e) => notify(getErrorMessage(e), "error"))}
                >
                  <Icon name="download" size={16} /> {r.fileAvailable === false ? "File unavailable" : "Download"}
                </button>
                {canDeleteReports && (
                  <button
                    className="btn-danger"
                    type="button"
                    disabled={deletingReportId !== null}
                    onClick={() => void deleteReport(r)}
                  >
                    {deletingReportId === r.id ? "Deleting..." : "Delete"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon="file"
            title="No diagnosis reports yet"
            text={isPro ? "Upload a diagnosis report for one of your patients." : "Diagnosis reports shared by your care team will appear here."}
          />
        )}
      </div>

      {uploading && (
        <UploadReportModal
          onClose={() => setUploading(false)}
          onUploaded={() => {
            setUploading(false);
            notify("Diagnosis report uploaded securely");
            void reload();
          }}
        />
      )}
    </>
  );
}
