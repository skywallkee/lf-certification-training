import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { estimateSeconds, narrationHash, splitSentences, spokenText, type Diagrams, type Video } from "@lfct/curriculum";
import { lesson as lessonTable } from "@lfct/curriculum/db";
import type { PlayerScene } from "@/components/lesson-video";
import { getDb } from "@/db";
import { env } from "@/env";

/**
 * Lesson video narration. Every narrated sentence is addressed by narrationHash(voice, speed, text): the player
 * asks /api/narration/<lesson>/<hash>, the server checks the hash belongs to that lesson's current script, and
 * answers from the cache folder or asks the narrator service (Kokoro) once and keeps the MP3. Changing a sentence
 * changes its hash, so stale audio is never served and browsers can cache each file for good.
 */

export interface NarratedSentence {
  hash: string;
  text: string;
  voice: string;
  speed: number;
}

export function narratedSentences(video: Video): NarratedSentence[] {
  return video.scenes.flatMap((s) => splitSentences(s.narration).map((text) => ({ text, voice: video.voice, speed: video.speed, hash: narrationHash(video.voice, video.speed, text) })));
}

/** Player props for a lesson video. `lessonId` "preview" makes admin-only URLs that carry the text (editor preview). */
export function playerScenes(lessonId: string, video: Video, diagrams: Diagrams): PlayerScene[] {
  const narrator = Boolean(env.narration.narratorUrl);
  return video.scenes.map((s) => ({
    id: s.id,
    title: s.title,
    visual: s.visual,
    ...(s.visual.kind === "diagram" && diagrams[s.visual.diagram] ? { diagram: diagrams[s.visual.diagram] } : {}),
    sentences: splitSentences(s.narration).map((text) => {
      const hash = narrationHash(video.voice, video.speed, text);
      const query = lessonId === "preview" ? `?${new URLSearchParams({ t: text, v: video.voice, s: String(video.speed) })}` : "";
      const say = spokenText(text);
      return { text, ...(say !== text ? { say } : {}), est: estimateSeconds(text, video.speed) + 0.25, src: narrator ? `/api/narration/${encodeURIComponent(lessonId)}/${hash}${query}` : null };
    }),
  }));
}

function fileOf(hash: string) {
  return path.join(env.narration.cacheDir, `${hash}.mp3`);
}

export async function cachedNarration(hash: string): Promise<Buffer | null> {
  if (!/^[0-9a-f]{32}$/.test(hash)) return null;
  try {
    return await readFile(fileOf(hash));
  } catch {
    return null;
  }
}

const inFlight = new Map<string, Promise<Buffer>>();

/**
 * The MP3 for one sentence: from the cache, or synthesised by the narrator (one request per sentence at a time).
 * `lessonId` only names the lesson in the narrator's log.
 */
export async function narrate(s: NarratedSentence, lessonId?: string): Promise<Buffer> {
  const cached = await cachedNarration(s.hash);
  if (cached) return cached;
  const url = env.narration.narratorUrl;
  if (!url) throw new NarratorUnavailable("NARRATOR_URL is not set");
  let job = inFlight.get(s.hash);
  if (!job) {
    job = (async () => {
      const res = await fetch(`${url.replace(/\/$/, "")}/speak`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(lessonId ? { "x-lesson": lessonId } : {}) },
        // The narrator gets the spoken form ("et-see-dee"); captions keep the written word (pronunciation.ts).
        body: JSON.stringify({ text: spokenText(s.text), voice: s.voice, speed: s.speed }),
        signal: AbortSignal.timeout(120_000),
      }).catch((err: unknown) => {
        throw new NarratorUnavailable(err instanceof Error ? err.message : String(err));
      });
      if (!res.ok) throw new NarratorUnavailable(`narrator answered ${res.status}`);
      const audio = Buffer.from(await res.arrayBuffer());
      await mkdir(env.narration.cacheDir, { recursive: true });
      const tmp = `${fileOf(s.hash)}.${process.pid}.tmp`;
      await writeFile(tmp, audio);
      await rename(tmp, fileOf(s.hash));
      return audio;
    })().finally(() => inFlight.delete(s.hash));
    inFlight.set(s.hash, job);
  }
  return job;
}

export class NarratorUnavailable extends Error {}

/** The sentence with this hash in a lesson's current video, if any (and if learners may see the lesson). */
export async function lessonSentence(lessonId: string, hash: string, admin: boolean): Promise<NarratedSentence | null> {
  const [row] = await getDb().select({ video: lessonTable.video, published: lessonTable.published }).from(lessonTable).where(eq(lessonTable.id, lessonId));
  if (!row?.video || (!row.published && !admin)) return null;
  return narratedSentences(row.video).find((s) => s.hash === hash) ?? null;
}

/**
 * Synthesises every missing sentence of the published lesson videos, one at a time, so learners rarely wait for
 * the narrator. Run at start-up and after a lesson is saved. Returns how many files it made. Logs one line per
 * lesson that needed work (the narrator logs its own start and summary lines); cached lessons only count in the
 * totals.
 */
export async function prewarmNarration(onlyLesson?: string): Promise<{ lessons: number; made: number; cached: number; failed: number; stopped: boolean }> {
  const total = { lessons: 0, made: 0, cached: 0, failed: 0, stopped: false };
  if (!env.narration.narratorUrl) return total;
  const rows = await getDb().select({ id: lessonTable.id, video: lessonTable.video, published: lessonTable.published }).from(lessonTable);
  for (const row of rows) {
    if (!row.video || (onlyLesson ? row.id !== onlyLesson : !row.published)) continue;
    total.lessons++;
    const started = Date.now();
    let made = 0;
    let cached = 0;
    let failed = 0;
    let firstError = "";
    for (const s of narratedSentences(row.video)) {
      if (await cachedNarration(s.hash)) {
        cached++;
        continue;
      }
      try {
        await narrate(s, row.id);
        made++;
      } catch (err) {
        failed++;
        firstError ||= err instanceof Error ? err.message : String(err);
        // The narrator is down or broken: stop instead of failing every sentence of every lesson.
        if (total.failed + failed >= 3 && total.made + made === 0) {
          total.stopped = true;
          break;
        }
      }
    }
    total.made += made;
    total.cached += cached;
    total.failed += failed;
    if (failed > 0) console.error(`[narration] ${row.id}: ${failed} sentence(s) could not be narrated (${firstError}); ${made} narrated, ${cached} already cached`);
    else if (made > 0) console.info(`[narration] ${row.id}: narrated ${made} new sentence(s) in ${Math.round((Date.now() - started) / 1000)}s, ${cached} already cached`);
    if (total.stopped) {
      console.error("[narration] the narrator is not answering, so narration stopped; videos use the browser's voice until it is back");
      break;
    }
  }
  return total;
}
