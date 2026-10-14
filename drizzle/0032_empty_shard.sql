CREATE TABLE "rate_windows" (
	"key" varchar(160) PRIMARY KEY NOT NULL,
	"windowStart" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
