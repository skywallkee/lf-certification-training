ALTER TYPE "public"."quiz_kind" ADD VALUE 'lesson';--> statement-breakpoint
ALTER TABLE "quiz" ADD COLUMN "lesson_id" text;--> statement-breakpoint
CREATE INDEX "quiz_lesson_idx" ON "quiz" USING btree ("user_id","lesson_id");