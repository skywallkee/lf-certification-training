ALTER TYPE "public"."lab_check_kind" ADD VALUE 'lock';--> statement-breakpoint
ALTER TABLE "lab_session" ADD COLUMN "task_clock" jsonb;