CREATE TABLE "wallet_calls" (
	"wallet" text NOT NULL,
	"mint" text NOT NULL,
	"post_ts" timestamp with time zone NOT NULL,
	"first_asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_calls_wallet_mint_pk" PRIMARY KEY("wallet","mint")
);
