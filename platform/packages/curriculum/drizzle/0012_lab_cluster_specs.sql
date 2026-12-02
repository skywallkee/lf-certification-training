ALTER TABLE "lab" ADD COLUMN "cluster_specs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lab" ADD COLUMN "capacity_units" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- Labs already in the table are one k3s node per cluster: one unit each, until the next ingest writes the real value.
UPDATE "lab" SET "capacity_units" = greatest(coalesce(cardinality("clusters"), 1), 1);
