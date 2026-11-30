CREATE TABLE "lesson_section" (
	"cert_code" text NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"position" integer NOT NULL,
	"lesson_ids" text[] NOT NULL,
	"file" text NOT NULL,
	CONSTRAINT "lesson_section_cert_code_key_pk" PRIMARY KEY("cert_code","key")
);
--> statement-breakpoint
ALTER TABLE "lesson_section" ADD CONSTRAINT "lesson_section_cert_code_certification_code_fk" FOREIGN KEY ("cert_code") REFERENCES "public"."certification"("code") ON DELETE no action ON UPDATE no action;