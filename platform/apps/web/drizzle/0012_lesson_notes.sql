CREATE TYPE "public"."lesson_note_kind" AS ENUM('lesson', 'text', 'video');--> statement-breakpoint
CREATE TABLE "lesson_note" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"lesson_id" text NOT NULL,
	"body" text NOT NULL,
	"kind" "lesson_note_kind" DEFAULT 'lesson' NOT NULL,
	"block" integer,
	"heading" text,
	"quote" text,
	"video_sentence" integer,
	"video_seconds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lesson_note" ADD CONSTRAINT "lesson_note_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_note_user_lesson_idx" ON "lesson_note" USING btree ("user_id","lesson_id");--> statement-breakpoint
CREATE INDEX "lesson_note_user_updated_idx" ON "lesson_note" USING btree ("user_id","updated_at");--> statement-breakpoint
-- The one free-form note a lesson used to have becomes that lesson's first note (pinned to the whole lesson).
INSERT INTO "lesson_note" ("id", "user_id", "lesson_id", "body", "kind", "created_at", "updated_at")
SELECT substr(md5("user_id" || ':' || "target_id"), 1, 12), "user_id", "target_id", "body", 'lesson', "updated_at", "updated_at"
FROM "note" WHERE "target_type" = 'lesson';--> statement-breakpoint
DELETE FROM "note" WHERE "target_type" = 'lesson';
