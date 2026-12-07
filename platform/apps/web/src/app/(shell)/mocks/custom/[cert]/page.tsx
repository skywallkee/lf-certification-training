import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MOCK_MODES } from "@lfct/labs";
import { examShape, parseMockConfig } from "@lfct/curriculum/custom-mock";
import { CustomMockSetup } from "@/components/mocks/custom-mock-setup";
import { mockBlockMessage } from "@/components/mocks/start-mock";
import { en } from "@/messages/en";
import { getCatalog } from "@/server/catalog";
import { certForMock, getMockPool } from "@/server/custom-mocks";
import { getCapacity, getUsage } from "@/server/labs";
import { getMock, getMockAttemptsUsed, mockAllowance, mockBlockFor, usedFor } from "@/server/mocks";
import { requireUser } from "@/server/session";

export async function generateMetadata({ params }: { params: Promise<{ cert: string }> }): Promise<Metadata> {
  return { title: en.customMocks.title((await params).cert.toUpperCase()) };
}

export default async function CustomMockPage({
  params,
  searchParams,
}: {
  params: Promise<{ cert: string }>;
  searchParams: Promise<{ from?: string; error?: string; blocked?: string; mode?: string }>;
}) {
  const code = (await params).cert.toUpperCase();
  const user = await requireUser(`/mocks/custom/${code.toLowerCase()}`);
  const cert = certForMock((await getCatalog()).certs.get(code));
  if (!cert) notFound();
  const { from, error, blocked } = await searchParams;
  const [pool, used, usage, capacity, earlier] = await Promise.all([
    getMockPool(cert.code),
    getMockAttemptsUsed(user.id),
    getUsage(user.id),
    getCapacity(),
    from && /^custom-[a-z0-9-]{1,40}$/.test(from) ? getMock(from) : Promise.resolve(null),
  ]);
  const initial = earlier?.origin === "generated" && earlier.examConfig?.owner === user.id ? parseMockConfig(earlier.examConfig, cert) : null;
  const modes = MOCK_MODES.map((mode) => {
    const block = mockBlockFor({ certCode: cert.code, capacityUnits: 1 }, mode, used, usage, capacity);
    return {
      mode,
      left: en.mocks.left(usedFor(used, cert.code, mode), mockAllowance(mode)),
      blocked: block?.reason === "quota" ? mockBlockMessage(block, mode) : null,
    };
  });
  const shared = mockBlockFor({ certCode: cert.code, capacityUnits: 1 }, "exam", used, usage, capacity);
  const notice =
    error === "empty"
      ? en.customMocks.empty
      : error === "too-big"
        ? en.customMocks.tooBig
        : shared && shared.reason !== "quota"
          ? mockBlockMessage(shared, "exam")
          : blocked
            ? "That mode cannot start now."
            : null;

  return (
    <article className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-[13px] text-muted-foreground">
        <Link href="/mocks">Mock exams</Link> / <span aria-current="page">Build a {cert.code} mock exam</span>
      </nav>
      <header className="flex flex-col gap-2">
        <h1 className="text-[30px] font-bold">{en.customMocks.title(cert.code)}</h1>
        <p className="max-w-[72ch] text-[15px] text-muted-foreground">{en.customMocks.lead}</p>
        <p className="text-sm">{pool.length} tasks in the {cert.code} pool.</p>
      </header>
      {shared?.reason === "active-session" ? (
        <p role="status" className="rounded-md bg-warning-soft px-4 py-3 text-[15px]">
          {en.mocks.activeSession} <Link href={`/labs/sessions/${shared.sessionId}`}>Go to it</Link>
        </p>
      ) : null}
      <CustomMockSetup cert={cert} pool={pool} passPercent={examShape(cert.code).passPercent} modes={modes} initial={initial} notice={notice} />
    </article>
  );
}
