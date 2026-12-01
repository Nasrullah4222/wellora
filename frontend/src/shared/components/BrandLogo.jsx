import { Link } from "react-router-dom";

export function BrandLogo({
  to = "/",
  className = "",
  imageClassName = "h-10 w-10",
  nameClassName = "font-display text-xl font-extrabold tracking-tight text-navy",
}) {
  return (
    <Link to={to} className={`inline-flex items-center gap-2.5 ${className}`} aria-label="Wellora home">
      <img src="/assets/logo/logo.png" alt="" className={`shrink-0 object-contain ${imageClassName}`} />
      <span className={nameClassName}>Wellora</span>
    </Link>
  );
}
