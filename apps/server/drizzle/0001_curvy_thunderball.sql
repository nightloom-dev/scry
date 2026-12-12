ALTER TABLE "incidents" ADD COLUMN "last_ring_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "ring_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "installs" ADD COLUMN "wallet" text;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_install_token_unique" UNIQUE("install_token");