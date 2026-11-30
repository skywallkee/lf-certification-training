CREATE TABLE "lesson_activity" (
	"user_id" text NOT NULL,
	"lesson_id" text NOT NULL,
	"read_pct" integer DEFAULT 0 NOT NULL,
	"read_position" integer DEFAULT 0 NOT NULL,
	"video_pct" integer DEFAULT 0 NOT NULL,
	"video_position" integer DEFAULT 0 NOT NULL,
	"video_watched" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_activity_user_id_lesson_id_pk" PRIMARY KEY("user_id","lesson_id")
);
--> statement-breakpoint
ALTER TABLE "lesson_activity" ADD CONSTRAINT "lesson_activity_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;