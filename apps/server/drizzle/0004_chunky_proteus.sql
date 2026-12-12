ALTER TABLE "insider_sets" ADD COLUMN "meta" jsonb;--> statement-breakpoint
-- a database that already has several open incidents for one watch: keep the newest open one, resolve the rest, so the unique index can be built
UPDATE "incidents" SET "resolved_at" = now() WHERE "resolved_at" IS NULL AND "id" NOT IN (SELECT DISTINCT ON ("watch_id") "id" FROM "incidents" WHERE "resolved_at" IS NULL ORDER BY "watch_id", "started_at" DESC, "id" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_open_watch_uq" ON "incidents" USING btree ("watch_id") WHERE "incidents"."resolved_at" is null;
