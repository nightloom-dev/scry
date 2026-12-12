CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" text,
	"action" text NOT NULL,
	"data" jsonb,
	"ts" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credits_usage" (
	"day" text NOT NULL,
	"priority" text NOT NULL,
	"rest_calls" integer DEFAULT 0 NOT NULL,
	"ws_messages" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "credits_usage_day_priority_pk" PRIMARY KEY("day","priority")
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" text,
	"install_token" text NOT NULL,
	"fcm_token" text NOT NULL,
	"locale" text,
	"alarm_prefs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "devices_fcm_token_unique" UNIQUE("fcm_token")
);
--> statement-breakpoint
CREATE TABLE "drills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" text NOT NULL,
	"pack_slug" text NOT NULL,
	"drill_mint" text,
	"drill_pool" text,
	"status" text NOT NULL,
	"started_at" timestamp with time zone,
	"result" jsonb
);
--> statement-breakpoint
CREATE TABLE "entitlements" (
	"wallet" text PRIMARY KEY NOT NULL,
	"tier" text NOT NULL,
	"source" text NOT NULL,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"watch_id" uuid NOT NULL,
	"incident_id" uuid,
	"stage" text NOT NULL,
	"signature" text NOT NULL,
	"status" text NOT NULL,
	"amount_in" bigint,
	"amount_out" bigint,
	"latency_ms" integer,
	CONSTRAINT "executions_signature_unique" UNIQUE("signature")
);
--> statement-breakpoint
CREATE TABLE "incident_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"incident_id" uuid NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"watch_id" uuid NOT NULL,
	"level" text NOT NULL,
	"signals" jsonb NOT NULL,
	"headline" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"call_status" text NOT NULL,
	"execution_id" uuid,
	"saved_usd_est" text,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "insider_sets" (
	"mint" text PRIMARY KEY NOT NULL,
	"addresses" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "installs" (
	"install_token" text PRIMARY KEY NOT NULL,
	"platform" text,
	"app_version" text,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"hash" text PRIMARY KEY NOT NULL,
	"verdict_id" uuid NOT NULL,
	"wallet" text,
	"memo_signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rwa_mints" (
	"mint" text PRIMARY KEY NOT NULL,
	"rwa_id" text NOT NULL,
	"issuer_id" text NOT NULL,
	"symbol" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"refresh_hash" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgt_claims" (
	"sgt_mint" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skr_payments" (
	"signature" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"purpose" text NOT NULL,
	"amount" bigint NOT NULL,
	"order_id" text,
	"verified_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tips" (
	"signature" text PRIMARY KEY NOT NULL,
	"vote_ref" text NOT NULL,
	"from_wallet" text NOT NULL,
	"to_wallet" text NOT NULL,
	"amount" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "token_index" (
	"mint" text PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"name" text,
	"prefix8" text NOT NULL,
	"suffix8" text NOT NULL,
	"source" text NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"wallet" text PRIMARY KEY NOT NULL,
	"locale" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "votes" (
	"sgt_mint" text NOT NULL,
	"mint" text NOT NULL,
	"label" text NOT NULL,
	"wallet" text NOT NULL,
	"price_at_vote" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "votes_sgt_mint_mint_pk" PRIMARY KEY("sgt_mint","mint")
);
--> statement-breakpoint
CREATE TABLE "watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet" text NOT NULL,
	"mint" text NOT NULL,
	"pool" text NOT NULL,
	"dex" text NOT NULL,
	"cluster" text NOT NULL,
	"mode" text NOT NULL,
	"sensitivity" text NOT NULL,
	"status" text NOT NULL,
	"guard_pda" text,
	"floor_q64" text,
	"stage_b" boolean DEFAULT false NOT NULL,
	"b_trigger_bps" integer,
	"protected_amount" bigint,
	"armed_signature" text
);
--> statement-breakpoint
CREATE TABLE "xray_verdicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mint" text NOT NULL,
	"level" text NOT NULL,
	"score" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"hash" text NOT NULL,
	"rules_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "xray_verdicts_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "xray_views" (
	"sgt_mint" text NOT NULL,
	"mint" text NOT NULL,
	"hour_bucket" timestamp with time zone NOT NULL,
	CONSTRAINT "xray_views_sgt_mint_mint_hour_bucket_pk" PRIMARY KEY("sgt_mint","mint","hour_bucket")
);
--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_events" ADD CONSTRAINT "incident_events_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_verdict_id_xray_verdicts_id_fk" FOREIGN KEY ("verdict_id") REFERENCES "public"."xray_verdicts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "token_index_prefix8_idx" ON "token_index" USING btree ("prefix8");--> statement-breakpoint
CREATE INDEX "token_index_suffix8_idx" ON "token_index" USING btree ("suffix8");--> statement-breakpoint
CREATE INDEX "token_index_symbol_lower_idx" ON "token_index" USING btree (lower("symbol"));--> statement-breakpoint
CREATE UNIQUE INDEX "watches_active_uq" ON "watches" USING btree ("wallet","mint","cluster") WHERE "watches"."status" not in ('EXECUTED', 'CANCELLED');