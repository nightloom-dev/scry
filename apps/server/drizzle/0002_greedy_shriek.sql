ALTER TABLE "watches" ALTER COLUMN "pool" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "floor_pct" double precision;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "armed_at" timestamp with time zone;