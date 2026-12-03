"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { getDb } from "@/db";
import { flag } from "@/db/schema";
import { requireAdmin } from "@/server/session";

export async function resolveFlagAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = z.coerce.number().int().positive().parse(form.get("flagId"));
  await getDb().update(flag).set({ status: "resolved", resolvedAt: new Date() }).where(eq(flag.id, id));
  revalidatePath("/admin");
}
