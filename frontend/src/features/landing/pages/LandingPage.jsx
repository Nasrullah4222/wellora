/*
 * @feature: Public Landing Page
 * @description: Marketing entry page with navigation to sign-in / registration
 *               and a short explanation of the three roles. Signed-in users are
 *               redirected straight to their dashboard.
 */
import { Link, Navigate } from "react-router-dom";
import { Icon } from "@/shared/components/Icon";
import { BrandLogo } from "@/shared/components/BrandLogo";
import { useAuth } from "@/features/auth/hooks/AuthContext";

const careOptions = [
  {
    image: "/assets/images/doctor1.png",
    alt: "Doctor ready to provide care",
    icon: "doctor",
    title: "Doctor consultations",
    text: "Connect with a doctor for virtual or in-person appointments.",
    link: "Explore doctor care",
  },
  {
    image: "/assets/images/nurse1.png",
    alt: "Nurse supporting a patient",
    icon: "nurse",
    title: "Nursing at home",
    text: "Get support with everyday care, right where you feel comfortable.",
    link: "Explore nursing care",
  },
  {
    image: "/assets/images/nurse2.png",
    alt: "Nurse ready to help",
    icon: "video",
    title: "Care that stays connected",
    text: "Keep appointments, care updates and health documents together.",
    link: "Create your account",
  },
];

export default function LandingPage() {
  const { user } = useAuth();
  if (user) return <Navigate to="/dashboard" replace />;

  return (
    <div className="min-h-screen overflow-hidden bg-[#fbfcfa]">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8 lg:px-10">
        <BrandLogo nameClassName="font-display text-2xl font-extrabold tracking-tight text-navy" />

        <nav className="flex items-center gap-2 sm:gap-6" aria-label="Main navigation">
          <a href="#care" className="hidden text-sm font-semibold text-ink transition hover:text-brand sm:inline">
            Our care
          </a>
          <Link to="/auth" className="rounded-xl px-3 py-2.5 text-sm font-semibold text-navy transition hover:bg-brand-soft">
            Sign in
          </Link>
          <Link to="/auth?mode=register" className="btn-primary !rounded-xl !px-4 !py-2.5">
            Get started
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-7xl px-5 pb-14 pt-5 sm:px-8 sm:pb-20 sm:pt-10 lg:px-10 lg:pb-24">
          <div className="grid items-center gap-10 overflow-hidden rounded-[2rem] bg-[#edf5f0] px-6 pt-10 sm:px-10 md:grid-cols-[1fr_0.95fr] md:gap-3 md:px-12 md:pt-0 lg:px-16">
            <div className="relative z-10 pb-10 md:py-16 lg:py-20">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#d6e8df] bg-white/80 px-3.5 py-2 text-xs font-bold uppercase tracking-[0.12em] text-brand">
                <Icon name="sparkles" size={15} />
                Care, made personal
              </span>
              <h1 className="mt-6 max-w-xl text-4xl font-extrabold leading-[1.08] tracking-tight text-navy sm:text-5xl lg:text-6xl">
                Better care, <span className="text-brand">closer to home.</span>
              </h1>
              <p className="mt-5 max-w-lg text-base leading-7 text-muted sm:text-lg">
                Find the care you need, connect with trusted professionals and keep your health journey in one secure place.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link to="/auth?mode=register" className="btn-primary !rounded-xl !px-5 !py-3">
                  Get started today <Icon name="arrow" size={17} />
                </Link>
                <Link to="/auth" className="btn-outline !rounded-xl !border-[#d5e4dc] !bg-white/70 !px-5 !py-3">
                  Sign in
                </Link>
              </div>
              <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium text-ink">
                <span className="inline-flex items-center gap-2">
                  <Icon name="shield" size={17} className="text-brand" />
                  Your information stays protected
                </span>
                <span className="inline-flex items-center gap-2">
                  <Icon name="check" size={17} className="text-brand" />
                  Care on your terms
                </span>
              </div>
            </div>

            <div className="relative mx-auto flex w-full max-w-xl items-center justify-center self-stretch md:min-h-[490px]">
              <div className="absolute inset-x-4 bottom-0 top-8 rounded-t-[48%] bg-[#dcebe2] md:top-16" />
              <div className="absolute right-0 top-8 h-20 w-20 rounded-full border border-white/70 bg-white/50 md:right-4 md:top-16" />
              <img
                src="/assets/images/Intro_Doctor&Nurse_Camera_Pose.png"
                alt="A doctor and nurse welcoming you to Wellora"
                className="relative z-10 max-h-[440px] w-full translate-y-3 rounded-2xl object-contain object-bottom md:max-h-[520px]"
              />
            </div>
          </div>
        </section>

        <section id="care" className="mx-auto max-w-7xl scroll-mt-8 px-5 pb-16 sm:px-8 sm:pb-20 lg:px-10 lg:pb-24">
          <div className="mb-8 flex flex-col gap-3 sm:mb-10 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <span className="text-xs font-bold uppercase tracking-[0.16em] text-brand">Care for every step</span>
              <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-navy sm:text-4xl">Your health, your way.</h2>
            </div>
            <p className="max-w-md text-sm leading-6 text-muted sm:text-base">
              From finding the right professional to keeping your care organized, Wellora helps make the next step easier.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {careOptions.map((option) => (
              <article key={option.title} className="group overflow-hidden rounded-2xl border border-line bg-white shadow-[0_4px_18px_rgba(22,63,70,0.04)] transition duration-200 hover:-translate-y-1 hover:shadow-[0_14px_36px_rgba(22,63,70,0.1)]">
                <div className="relative mx-3 mt-3 flex h-48 items-end justify-center overflow-hidden rounded-xl bg-[#edf5f0]">
                  <div className="absolute -bottom-16 h-52 w-52 rounded-full bg-[#dcebe2]" />
                  <img src={option.image} alt={option.alt} className="relative h-full max-w-full object-contain object-bottom" />
                </div>
                <div className="p-6">
                  <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                    <Icon name={option.icon} size={19} />
                  </span>
                  <h3 className="text-lg font-bold text-navy">{option.title}</h3>
                  <p className="mt-2 min-h-12 text-sm leading-6 text-muted">{option.text}</p>
                  <Link to="/auth?mode=register" className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-brand transition group-hover:gap-3">
                    {option.link} <Icon name="arrow" size={16} />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-16 sm:px-8 sm:pb-20 lg:px-10">
          <div className="flex flex-col gap-7 rounded-[2rem] bg-navy px-6 py-9 text-white sm:px-10 sm:py-11 md:flex-row md:items-center md:justify-between lg:px-14">
            <div className="max-w-2xl">
              <span className="text-xs font-bold uppercase tracking-[0.16em] text-[#b8d8ca]">A simpler way to manage care</span>
              <h2 className="mt-3 text-3xl font-extrabold leading-tight text-white sm:text-4xl">Take the next step toward feeling supported.</h2>
              <p className="mt-3 max-w-xl text-sm leading-6 text-white/75 sm:text-base">
                Create your Wellora account to connect with care professionals and keep important health details close at hand.
              </p>
            </div>
            <Link to="/auth?mode=register" className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-navy transition hover:bg-[#edf5f0]">
              Create an account <Icon name="arrow" size={17} />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-5 py-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-10">
          <BrandLogo imageClassName="h-8 w-8" nameClassName="font-display font-extrabold text-navy" />
          <p>Care that keeps you connected.</p>
          <Link to="/auth" className="font-semibold text-brand hover:text-brand-dark">Sign in to your account</Link>
        </div>
      </footer>
    </div>
  );
}
