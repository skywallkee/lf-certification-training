import { NextResponse } from "next/server";
import * as z from "zod";
import { getCheckProgress, getSession } from "@/server/labs";
import { getUser } from "@/server/session";

/**
 * Where the session's grading run stands, for the player's progress display: the lab controller grades in the
 * background and the player asks here every second or two. Owner only. A final grading shows counts only.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "not found" }, { status: 404 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const s = await getSession(id, user.id);
  if (!s) return NextResponse.json({ error: "not found" }, { status: 404 });
  const active = s.status === "ready";
  try {
    return NextResponse.json({ progress: active ? await getCheckProgress(id) : null, active }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The lab controller is not reachable." }, { status: 503 });
  }
}
