import { NextResponse } from "next/server";
import * as z from "zod";
import { getCatalog } from "@/server/catalog";
import { saveLessonActivity } from "@/server/lesson-progress";
import { getUser } from "@/server/session";

const Patch = z
  .object({
    readPct: z.number().min(0).max(100),
    readPosition: z.number().min(0).max(1000),
    videoPct: z.number().min(0).max(100),
    videoPosition: z.number().int().min(0).max(10_000),
    videoWatched: z.array(z.number().int().min(0).max(10_000)).max(2_000),
  })
  .partial()
  .strict();

/**
 * The lesson page reports reading and video progress here (debounced, and with sendBeacon when the page goes away),
 * like the lab player's state (labs/sessions/[id]/state). Signed-in learners only; the session cookie is SameSite.
 */
export async function POST(request: Request, { params }: { params: Promise<{ lesson: string }> }) {
  const { lesson } = await params;
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });
  const catalog = await getCatalog();
  const meta = catalog.lessonsById.get(lesson);
  if (!meta) return NextResponse.json({ error: "not found" }, { status: 404 });
  const parsed = Patch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { activity, done } = await saveLessonActivity(user.id, lesson, parsed.data);
  return NextResponse.json({ readPct: activity.readPct, videoPct: activity.videoPct, done }, { headers: { "cache-control": "no-store" } });
}
