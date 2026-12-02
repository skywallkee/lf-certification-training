CREATE TABLE "study_day" (
	"user_id" text NOT NULL,
	"day" date NOT NULL,
	"minutes" integer NOT NULL,
	CONSTRAINT "study_day_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "study_pin" (
	"user_id" text NOT NULL,
	"cert_code" text NOT NULL,
	"item_key" text NOT NULL,
	"day" date NOT NULL,
	CONSTRAINT "study_pin_user_id_cert_code_item_key_pk" PRIMARY KEY("user_id","cert_code","item_key")
);
--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "study_minutes" jsonb;--> statement-breakpoint
ALTER TABLE "study_day" ADD CONSTRAINT "study_day_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_pin" ADD CONSTRAINT "study_pin_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;