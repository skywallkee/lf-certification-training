CREATE TABLE "mock_task" (
	"id" text PRIMARY KEY NOT NULL,
	"cert_code" text NOT NULL,
	"domain" text NOT NULL,
	"competency" text NOT NULL,
	"difficulty" text NOT NULL,
	"title" text NOT NULL,
	"points" integer NOT NULL,
	"minutes" integer NOT NULL,
	"cluster_spec" jsonb NOT NULL,
	"exclusive" boolean DEFAULT false NOT NULL,
	"images" text[] DEFAULT '{}' NOT NULL,
	"setup" text,
	"workstation_setup" text,
	"solutions" jsonb NOT NULL,
	"wrong" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"body" text NOT NULL,
	"hints" text[] DEFAULT '{}' NOT NULL,
	"doc" jsonb,
	"docs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checks" jsonb NOT NULL,
	"mock" boolean DEFAULT false NOT NULL,
	"published" boolean DEFAULT true NOT NULL,
	"file" text NOT NULL,
	"content_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "exam_config" jsonb;--> statement-breakpoint
ALTER TABLE "mock_task" ADD CONSTRAINT "mock_task_cert_code_certification_code_fk" FOREIGN KEY ("cert_code") REFERENCES "public"."certification"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mock_task_pool_idx" ON "mock_task" USING btree ("cert_code","domain","difficulty");