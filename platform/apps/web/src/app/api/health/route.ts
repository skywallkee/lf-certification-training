import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

/**
 * Liveness for the monitor (compose service `monitor`, docs/self-hosting.md): 200 when the app answers and can query
 * the database, 503 otherwise. No auth and no details beyond ok/database, so it is safe to leave open.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    await getDb().execute(sql`select 1`);
    return NextResponse.json({ ok: true, database: "up" }, { headers });
  } catch {
    return NextResponse.json({ ok: false, database: "down" }, { status: 503, headers });
  }
}
