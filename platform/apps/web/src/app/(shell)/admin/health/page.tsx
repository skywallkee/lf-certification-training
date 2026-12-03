import type { Metadata } from "next";
import Link from "next/link";
import { HealthList } from "@/components/admin/health-list";
import { PageHeader } from "@/components/page-header";
import { env } from "@/env";
import { serverHealthChecks } from "@/server/health";
import { requireAdmin } from "@/server/session";

export const metadata: Metadata = { title: "Admin: system health" };
export const dynamic = "force-dynamic";

/**
 * Everything the app needs, checked on demand: the server's view (database, content, lab controller, narrator,
 * email) and this browser's view (the app address and the lab terminal WebSocket), so a terminal that will not
 * connect on one computer shows up here before a learner starts a lab.
 */
export default async function AdminHealthPage() {
  await requireAdmin();
  const server = await serverHealthChecks();
  return (
    <>
      <PageHeader
        title="System health"
        eyebrow={<Link href="/admin">Admin</Link>}
        lead="Checks the services the app needs from the server, then the lab terminal connection from this browser."
      />
      <HealthList server={server} terminalUrl={env.labs.terminalUrl} baseUrl={env.baseUrl} labsEnabled={env.labs.enabled} />
    </>
  );
}
