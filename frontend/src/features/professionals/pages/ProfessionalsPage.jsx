/*
 * @feature: Find Doctors / Book a Nurse Page
 * @description: Search available doctors by name or database specialty and open
 *               a booking modal for the chosen professional.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { BookingModal } from "@/features/bookings/components/BookingModal";
import { EmptyState, ErrorState, PageHeader, Spinner } from "@/shared/components/Feedback";
import { useToast } from "@/shared/components/Toast";
import { ProfessionalCard } from "../components/ProfessionalCard";
import { useProfessionals } from "../hooks/useProfessionals";
export default function ProfessionalsPage({ role }) {
  const { data, loading, error, reload, search, setSearch } = useProfessionals(role);
  const [selected, setSelected] = useState(null);
  const { notify } = useToast();
  const navigate = useNavigate();
  const isDoctor = role === "doctor";
  return (
    <>
      <PageHeader
        title={isDoctor ? "Find a doctor" : "Book a nurse"}
        subtitle={isDoctor ? "Top-rated specialists available this week" : "Trusted nurses who come to your home"}
      />

      <div className="mb-6">
        <label className="flex min-w-64 flex-1 items-center gap-2 rounded-xl border border-line bg-white px-3.5">
          <input
            className="w-full bg-transparent py-2.5 text-sm outline-none"
            type="search"
            aria-label={isDoctor ? "Search doctors by name or specialty" : "Search nurses by name or specialty"}
            placeholder={isDoctor ? "Search doctors by name or specialty..." : "Search nurses by name or specialty..."}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>

      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : data && data.length > 0 ? (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => (
            <ProfessionalCard key={p.id} pro={p} onBook={setSelected} onView={() => navigate(`/doctors/${p.id}`)} />
          ))}
        </div>
      ) : (
        <div className="panel">
          <EmptyState icon="search" title="No professionals found" text="Try a different name or specialty." />
        </div>
      )}

      {selected && (
        <BookingModal
          professional={selected}
          onClose={() => setSelected(null)}
          onBooked={() => {
            const name = selected.fullName;
            setSelected(null);
            notify(`Appointment request sent to ${name}.`);
            navigate("/appointments");
          }}
        />
      )}
    </>
  );
}
