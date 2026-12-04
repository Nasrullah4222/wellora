/*
 * @feature: Doctor Profile
 * @description: Shows a doctor's public profile and appointment-linked patient reviews.
 */
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BookingModal } from "@/features/bookings/components/BookingModal";
import { EmptyState, ErrorState, PageHeader, Spinner } from "@/shared/components/Feedback";
import { Avatar } from "@/shared/components/Avatar";
import { Icon } from "@/shared/components/Icon";
import { useToast } from "@/shared/components/Toast";
import { useAsync } from "@/shared/hooks/useAsync";
import { getErrorMessage } from "@/shared/lib/api";
import { money } from "@/shared/lib/format";
import { professionalService } from "../services/professionalService";

export default function DoctorProfilePage() {
  const { id } = useParams();
  const { data, loading, error, reload } = useAsync(() => professionalService.get(id), [id]);
  const [booking, setBooking] = useState(false);
  const { notify } = useToast();
  const navigate = useNavigate();
  const canRequest = Boolean(data?.online && data?.accepting);

  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorState message={error ?? "Doctor profile not found."} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title={data.fullName}
        subtitle={data.specialty || "Doctor"}
        action={
          <Link to="/doctors" className="btn-outline">
            Back to doctors
          </Link>
        }
      />

      <section className="panel mb-6 p-5 sm:p-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <Avatar initials={data.initials} id={data.id} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-navy">{data.fullName}</h2>
            <p className="text-sm text-muted">{data.specialty || "General Physician"}</p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink">
              <span className="inline-flex items-center gap-1.5">
                <Icon name="star" size={16} className="fill-amber-400 text-amber-400" />
                {data.rating.toFixed(1)} ({data.reviewCount} ratings)
              </span>
              {data.supportsVirtual && (
                <span className="inline-flex items-center gap-1.5">
                  <Icon name="video" size={16} />
                  Virtual consultations
                </span>
              )}
            </div>
            {data.bio ? (
              <p className="mt-4 whitespace-pre-line text-sm leading-6 text-muted">{data.bio}</p>
            ) : (
              <p className="mt-4 text-sm text-muted">No additional profile information is available.</p>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-start gap-3 sm:items-end">
            <div>
              <strong className="text-xl text-navy">{money(data.feeCents)}</strong>
              <span className="ml-1 text-xs text-muted">/ consult</span>
            </div>
            <p className={`text-xs font-semibold ${canRequest ? "text-green" : "text-muted"}`}>
              {canRequest ? "Currently receiving requests" : "Not currently receiving requests"}
            </p>
            <button className="btn-primary" disabled={!canRequest} onClick={() => setBooking(true)}>
              {canRequest ? "Request appointment" : "Not accepting requests"}
            </button>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-navy">Patient reviews</h2>
            <p className="mt-1 text-sm text-muted">Latest ratings and feedback from completed appointments.</p>
          </div>
          <span className="text-sm text-muted">{data.reviewCount} ratings</span>
        </div>
        {data.reviews.length > 0 ? (
          <ul className="space-y-3">
            {data.reviews.map((review) => (
              <li key={review.id} className="panel p-5">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 font-semibold text-navy">
                    <Icon name="star" size={16} className="fill-amber-400 text-amber-400" />
                    {review.rating} / 5
                  </span>
                  <time className="text-xs text-muted">{review.dateLabel}</time>
                </div>
                <p className="mt-3 whitespace-pre-line text-sm leading-6 text-ink">
                  {review.comment || "The patient left a rating without written feedback."}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="panel">
            <EmptyState icon="star" title="No reviews yet" text="Patient ratings and feedback will appear here." />
          </div>
        )}
      </section>

      {booking && (
        <BookingModal
          professional={data}
          onClose={() => setBooking(false)}
          onBooked={() => {
            setBooking(false);
            notify(`Appointment request sent to ${data.fullName}.`);
            navigate("/appointments");
          }}
        />
      )}
    </>
  );
}
