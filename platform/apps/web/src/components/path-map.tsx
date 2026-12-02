import Link from "next/link";
import { CertTile } from "@/components/cert-tile";
import { PageHeader } from "@/components/page-header";
import { PathSelector } from "@/components/path-selector";
import { formatLong } from "@/lib/dates";
import { groupsFor, KUBESTRONAUT, pathViewOf } from "@/lib/path";
import { pct } from "@/lib/readiness";
import { getCatalog } from "@/server/catalog";
import { getReadiness, getStatusViews, heldCerts } from "@/server/progress";
import type { getProfile } from "@/server/session";
import { learnerToday } from "@/server/today";

type Profile = NonNullable<Awaited<ReturnType<typeof getProfile>>>;

/**
 * The signed-in view of /certs: every cert as a tile with the learner's own status, readiness and a focus control.
 * Opening a tile leads to the cert page, which holds its lessons, practice and the exam status form.
 */
export async function PathMap({ userId, profile }: { userId: string; profile: Profile }) {
  const user = { id: userId };
  const today = learnerToday(profile);
  const catalog = await getCatalog();
  const views = await getStatusViews(user.id, catalog, today, profile.focusCert);
  const held = heldCerts(views);
  const active = [...views].filter(([, v]) => v.status === "booked" || v.status === "studying").map(([c]) => c);
  const readiness = new Map(
    await Promise.all(
      active.map(async (code) => {
        const r = await getReadiness(user.id, catalog.certs.get(code)!, today);
        return [code, r.sufficient ? pct(r.score) : null] as const;
      }),
    ),
  );
  const view = pathViewOf(profile.goal);
  const groups = groupsFor(view);
  const shown = new Set(groups.flatMap((g) => g.certs));
  // Certs outside the chosen title that the learner has already touched stay in sight, in a group of their own.
  const outside = [...views].filter(([code, v]) => !shown.has(code) && (v.status !== "not-started" || code === profile.focusCert)).map(([c]) => c);
  const scope = [...shown].filter((c) => catalog.certs.has(c));
  const passed = scope.filter((c) => held.has(c)).length;
  const total = catalog.certs.size;
  const expiring = [...views].filter(([code, v]) => (shown.has(code) || outside.includes(code)) && (v.status === "expiring" || v.status === "expired"));
  const future = [...catalog.certs.values()].filter((c) => shown.has(c.code) && c.requiredFrom && c.requiredFrom > today);
  const noneStarted = [...views.values()].every((v) => v.status === "not-started");
  const title = view === "kubestronaut" ? "Kubestronaut" : "Golden Kubestronaut";
  const tile = (code: string) => {
    const cert = catalog.certs.get(code);
    if (!cert) return null;
    return (
      <CertTile key={code} cert={cert} view={views.get(code)!} today={today} focus={profile.focusCert === code} readinessPct={readiness.get(code) ?? null} held={held} />
    );
  };
  const grid = "grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3";

  return (
    <>
      <PageHeader
        title="Certifications"
        lead={`${title}: ${passed} of ${scope.length} passed. ${view === "kubestronaut" ? `The ${KUBESTRONAUT.length} exams` : `All ${scope.length} certs`} must be current at the same time.`}
        actions={<PathSelector view={view} total={total} remember />}
      />
      <p className="-mt-2 mb-6 text-[15px] text-muted-foreground">
        Open a cert for its lessons, practice and exam date. <strong className="text-foreground">Set as focus</strong> picks the one you are studying now: Today and your plan follow it.
      </p>

      {expiring.length > 0 || future.length > 0 ? (
        <div role="status" className="mb-6 flex flex-col gap-1 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm">
          {expiring.map(([code, v]) => (
            <p key={code}>
              <strong>
                {code} {v.status === "expired" ? "expired" : "expires"} on {formatLong(v.expiresOn!)}.
              </strong>{" "}
              Renew it to stay on the path. <Link href={`/certs/${code.toLowerCase()}#status`}>Update its status</Link>
            </p>
          ))}
          {future.map((c) => (
            <p key={c.code}>
              {c.code} joins the Golden Kubestronaut bundle on {formatLong(c.requiredFrom!)}.
            </p>
          ))}
        </div>
      ) : null}

      {noneStarted ? (
        <p className="mb-6 rounded-lg border bg-card px-4 py-3 text-[15px]">
          New to the path? Most learners start with <Link href="/certs/kcna">KCNA</Link>: it covers the basics every other cert builds on.
        </p>
      ) : null}

      <div className="flex flex-col gap-8">
        {groups.map((group) => (
          <section key={group.key} aria-labelledby={`group-${group.key}`} className="flex flex-col gap-3">
            <h2 id={`group-${group.key}`} className="text-sm font-semibold text-muted-foreground">
              {group.name}
            </h2>
            <ul className={grid}>{group.certs.map(tile)}</ul>
          </section>
        ))}
        {outside.length > 0 ? (
          <section aria-labelledby="group-outside" className="flex flex-col gap-3">
            <h2 id="group-outside" className="text-sm font-semibold text-muted-foreground">
              Your other certs, outside Kubestronaut
            </h2>
            <ul className={grid}>{outside.map(tile)}</ul>
          </section>
        ) : null}
      </div>
      {view === "kubestronaut" ? (
        <p className="mt-6 text-[15px] text-muted-foreground">
          Golden Kubestronaut adds {total - scope.length} more certs. Switch to Golden Kubestronaut at the top to see them all.
        </p>
      ) : null}
    </>
  );
}
