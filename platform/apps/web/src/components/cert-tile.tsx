import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { setFocusAction } from "@/app/actions/study";
import { shownStatus, type CertStatusView } from "@/lib/cert-status";
import { formatShort } from "@/lib/dates";
import { PREREQUISITES } from "@/lib/path";
import { cn } from "@/lib/utils";
import type { CatalogCert } from "@/server/catalog";
import { StatusChip } from "./status-chip";
import { Progress } from "./ui/progress";

function detail(view: CertStatusView, cert: CatalogCert, today: string, readinessPct: number | null): string | null {
  switch (view.status) {
    case "passed":
      return `Expires ${formatShort(view.expiresOn!)}`;
    case "expiring":
      return `Expires ${formatShort(view.expiresOn!)}`;
    case "expired":
      return `Expired ${formatShort(view.expiresOn!)}`;
    case "booked":
      return [view.bookedFor ? `Exam ${formatShort(view.bookedFor)}` : null, readinessPct !== null ? `${readinessPct}% ready` : null].filter(Boolean).join(" · ") || null;
    case "studying":
      return readinessPct !== null ? `${readinessPct}% ready` : null;
    default:
      if (cert.requiredFrom && cert.requiredFrom > today) return `Required from ${formatShort(cert.requiredFrom)}`;
      return null;
  }
}

/**
 * One cert on the Certifications list. The whole tile opens the cert page (the "Open" link stretches over it); the
 * focus control sits on top of that so it stays its own button.
 */
export function CertTile({
  cert,
  view,
  today,
  focus,
  readinessPct,
  held,
}: {
  cert: CatalogCert;
  view: CertStatusView;
  today: string;
  focus: boolean;
  readinessPct: number | null;
  held: Set<string>;
}) {
  const prereq = PREREQUISITES[cert.code];
  const needsPrereq = prereq && !held.has(prereq) && view.status !== "passed" && view.status !== "expiring";
  const text = detail(view, cert, today, readinessPct);
  return (
    <li
      className={cn(
        "group relative flex flex-col gap-2 rounded-lg border bg-card p-4 transition-shadow hover:border-primary hover:shadow-md focus-within:border-primary",
        focus && "border-2 border-primary bg-primary-soft",
        view.status === "expiring" && !focus && "border-warning",
        view.status === "not-started" && !focus && "border-dashed border-input",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-base font-bold">{cert.code}</h3>
        {focus ? <span className="text-xs font-semibold uppercase tracking-wide text-primary">Focus</span> : null}
      </div>
      <p className="text-[13px] text-muted-foreground">{cert.name}</p>
      <div>
        <StatusChip status={shownStatus(view, focus)} />
      </div>
      {text ? <p className={cn("text-[13px] font-medium", view.status === "expiring" || view.status === "expired" ? "text-warning" : "text-muted-foreground")}>{text}</p> : null}
      {needsPrereq ? <p className="text-[13px] text-muted-foreground">Needs a current {prereq}</p> : null}
      {readinessPct !== null && (view.status === "studying" || view.status === "booked") ? (
        <Progress value={readinessPct} label={`${cert.code} readiness`} />
      ) : null}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-3">
        <Link
          href={`/certs/${cert.code.toLowerCase()}`}
          className="inline-flex min-h-6 items-center gap-1 text-sm font-semibold no-underline after:absolute after:inset-0 after:rounded-lg group-hover:underline"
        >
          Open {cert.code}
          <span className="sr-only">: {cert.name}</span>
          <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5" />
        </Link>
        {!focus ? (
          <form action={setFocusAction} className="relative z-10">
            <input type="hidden" name="cert" value={cert.code} />
            <button type="submit" className="min-h-6 text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground">
              Set as focus<span className="sr-only"> cert: {cert.code}</span>
            </button>
          </form>
        ) : null}
      </div>
    </li>
  );
}
