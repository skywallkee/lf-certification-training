/**
 * A small bridge between the lesson video and the notes panel (ADR 0030), so a note can be pinned to the moment
 * the video is at and a video note can jump the video back there. The player publishes where it is and registers
 * how to seek; the panel reads and asks. One lesson video per page.
 */

export interface VideoNow {
  /** Narrated sentence the video is on, counted across scenes. */
  sentence: number;
  /** Its start time in the video, in seconds. */
  seconds: number;
  playing: boolean;
  /** True once the learner has played or moved the video on this visit. */
  touched: boolean;
  sceneTitle: string;
}

let now: VideoNow | null = null;
let seek: ((sentence: number, play: boolean) => void) | null = null;
const listeners = new Set<() => void>();

export const lessonVideoBus = {
  get: (): VideoNow | null => now,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  publish(next: VideoNow | null): void {
    now = next;
    for (const l of listeners) l();
  },
  register(handler: ((sentence: number, play: boolean) => void) | null): void {
    seek = handler;
  },
  /** Moves the video to a sentence; false when the page has no video player. */
  seekTo(sentence: number, play = true): boolean {
    if (!seek) return false;
    seek(sentence, play);
    return true;
  },
};
