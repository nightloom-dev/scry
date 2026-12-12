ALTER TABLE "votes" ADD COLUMN "id" text DEFAULT gen_random_uuid()::text NOT NULL;--> statement-breakpoint
ALTER TABLE "votes" ADD COLUMN "liquidity_at_vote" double precision;--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_id_unique" UNIQUE("id");