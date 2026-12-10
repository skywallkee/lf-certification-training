import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { getDb } from "@/db";
import { discussionFollow, discussionPost, discussionVote, outboxEmail, profile } from "@/db/schema";
import { discussionCounts, loadDiscussion, notify, type TargetInfo } from "@/server/discussions";
import { unsubscribe, verifyUnsubscribe, discussionsUnsubscribeUrl } from "@/server/unsubscribe";
import { describeDb, newLearner } from "./helpers.ts";

const target = (id: string): TargetInfo => ({ type: "lesson", id, label: `Lesson: ${id}`, title: id, href: `/lessons/${id}` });

async function post(userId: string, targetId: string, body: string, extra: Partial<typeof discussionPost.$inferInsert> = {}) {
  const [row] = await getDb().insert(discussionPost).values({ userId, targetType: "lesson", targetId, body, ...extra }).returning();
  return row!;
}

describeDb("discussions against the database", () => {
  it("shows a hidden post only to its author and admins, and counts visible posts only", async () => {
    const [author, reader, admin] = [await newLearner(), await newLearner(), await newLearner({ role: "admin" })];
    const t = `lesson-${author}`;
    const visible = await post(author, t, "visible thread");
    await post(author, t, "hidden by reports", { status: "hidden", hiddenReason: "reports" });
    await post(reader, t, "a reply", { parentId: visible.id });
    await getDb().insert(discussionVote).values({ postId: visible.id, userId: reader });

    const asReader = await loadDiscussion("lesson", t, { id: reader, role: "user" });
    expect(asReader.threads.map((p) => p.body)).toEqual(["visible thread"]);
    expect(asReader.threads[0]).toMatchObject({ votes: 1, votedByMe: true, mine: false });
    expect(asReader.threads[0]!.replies.map((r) => r.body)).toEqual(["a reply"]);
    expect(asReader.total).toBe(2);

    const asAuthor = await loadDiscussion("lesson", t, { id: author, role: "user" });
    expect(asAuthor.threads.map((p) => p.body).sort()).toEqual(["hidden by reports", "visible thread"]);
    const asAdmin = await loadDiscussion("lesson", t, { id: admin, role: "admin" });
    expect(asAdmin.threads).toHaveLength(2);
    expect((await discussionCounts("lesson", [t, "nothing-here"])).get(t)).toBe(2);
  });

  it("emails followers once an hour per discussion, never the actor or someone who opted out", async () => {
    const [actor, follower, optedOut] = [await newLearner(), await newLearner(), await newLearner()];
    const t = `lesson-${actor}`;
    await getDb().insert(discussionFollow).values([actor, follower, optedOut].map((userId) => ({ userId, targetType: "lesson" as const, targetId: t })));
    await getDb().update(profile).set({ notifyDiscussions: false }).where(eq(profile.userId, optedOut));
    const emails = async () =>
      (await getDb().select().from(outboxEmail)).filter((m) => [actor, follower, optedOut].some((u) => m.to === `${u}@test.invalid`)).map((m) => m.to);

    await notify({ kind: "thread", target: target(t), actor: { id: actor, name: "Actor" }, body: "first", spoiler: false });
    await notify({ kind: "reply", target: target(t), actor: { id: actor, name: "Actor" }, body: "second", spoiler: false });
    expect(await emails()).toEqual([`${follower}@test.invalid`]);
  });

  it("unsubscribe links only work for their own learner and their own kind of email", async () => {
    const u = await newLearner();
    const url = new URL(discussionsUnsubscribeUrl(u));
    const [uParam, tParam] = [url.searchParams.get("u"), url.searchParams.get("t")];
    expect(verifyUnsubscribe(uParam, tParam, "discussions")).toBe(u);
    expect(verifyUnsubscribe(uParam, tParam, "reminders")).toBeNull();
    const other = Buffer.from("someone-else").toString("base64url");
    expect(verifyUnsubscribe(other, tParam, "discussions")).toBeNull();
    // A token with its last character changed (to "A", or to "E" when it already ends in "A": a 32-byte HMAC's last
    // base64url character is one of 16, so a fixed "A" left the token unchanged 1 time in 16).
    expect(verifyUnsubscribe(uParam, `${tParam!.slice(0, -1)}${tParam!.endsWith("A") ? "E" : "A"}`, "discussions")).toBeNull();
    expect(verifyUnsubscribe(uParam, "x".repeat(65), "discussions")).toBeNull();

    await unsubscribe(u, "reminders");
    const [p] = await getDb().select().from(profile).where(eq(profile.userId, u));
    expect(p).toMatchObject({ remindWeekly: false, remindNudge: false, remindExam: false, notifyDiscussions: true });
  });
});
