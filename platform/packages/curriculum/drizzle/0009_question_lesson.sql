ALTER TABLE "question" ADD COLUMN "lesson_id" text;--> statement-breakpoint
CREATE INDEX "question_lesson_idx" ON "question" USING btree ("lesson_id");