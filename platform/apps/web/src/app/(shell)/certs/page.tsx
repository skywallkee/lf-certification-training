import type { Metadata } from "next";
import Link from "next/link";
import { CoverageBadge } from "@/components/coverage-badge";
import { PageHeader } from "@/components/page-header";
import { groupsFor, parsePathView } from "@/lib/path";
import { PathSelector } from "@/components/path-selector";
import { ArrowRight } from "lucide-react";
import { PathMap } from "@/components/path-map";
import { certRefs, coverageOf, getCatalog } from "@/server/catalog";
import { getProfile, getUser } from "@/server/session";

export const metadata: Metadata = { title: "Certifications" };

/** Signed-in learners get their own path map here; visitors and learners still onboarding get the public catalogue. */
export default async function CertsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const user = await getUser();
  const profile = user ? await getProfile(user.id) : null;
  if (user && profile?.onboardedAt) return <PathMap userId={user.id} profile={profile} />;
  const catalog = await getCatalog();
  const view = parsePathView((await searchParams).view) ?? "golden";
  return (
    <>
      <PageHeader
        title="Certifications"
        lead={`${view === "kubestronaut" ? "The 5 Kubestronaut exams" : `All ${catalog.certs.size} Golden Kubestronaut certs`} with their official domains, weights and competencies. Open a cert to read its lessons. Open to everyone.`}
        actions={<PathSelector view={view} total={catalog.certs.size} remember={false} />}
      />
      <div className="flex flex-col gap-8">
        {groupsFor(view).map((group) => (
          <section key={group.key} aria-labelledby={`g-${group.key}`} className="flex flex-col gap-3">
            <h2 id={`g-${group.key}`} className="text-sm font-semibold text-muted-foreground">
              {group.name}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.certs.map((code) => {
                const cert = catalog.certs.get(code);
                if (!cert) return null;
                const refs = certRefs(cert);
                return (
                  <li key={code}>
                    <Link
                      href={`/certs/${code.toLowerCase()}`}
                      className="flex h-full flex-col gap-2 group rounded-lg border bg-card p-4 text-foreground no-underline transition-shadow hover:border-primary hover:text-foreground hover:shadow-md"
                    >
                      <span className="text-base font-bold">{code}</span>
                      <span className="text-sm text-muted-foreground">{cert.name}</span>
                      <span className="text-[13px] text-muted-foreground">
                        {cert.examStyle === "performance" ? "Performance-based" : "Multiple choice"}
                        {cert.durationMinutes ? ` · ${cert.durationMinutes} min` : ""} · {cert.domains.length} domains · {refs.length} competencies
                      </span>
                      <span className="mt-auto pt-1">
                        <CoverageBadge coverage={coverageOf(catalog, refs)} />
                      </span>
                      <span className="mt-1 inline-flex items-center gap-1 border-t pt-3 text-sm font-semibold text-primary group-hover:underline">
                        Open {code}
                        <ArrowRight aria-hidden="true" className="size-4" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
