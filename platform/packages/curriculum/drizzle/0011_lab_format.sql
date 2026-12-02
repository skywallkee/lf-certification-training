ALTER TABLE "lab" ADD COLUMN "seed" text;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "solutions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "wrong" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "lessons" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "lab_type" text;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "level" integer;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "scenario" text;--> statement-breakpoint
CREATE INDEX "lab_lessons_idx" ON "lab" USING gin ("lessons");