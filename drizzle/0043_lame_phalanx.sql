CREATE TABLE "game_scores" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(80) NOT NULL,
	"visitorId" varchar(40) NOT NULL,
	"day" varchar(10) NOT NULL,
	"nick" varchar(24) NOT NULL,
	"bestScore" integer NOT NULL,
	"plays" integer DEFAULT 1 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "game_scores_visitor_day_idx" ON "game_scores" USING btree ("slug","visitorId","day");--> statement-breakpoint
CREATE INDEX "game_scores_board_idx" ON "game_scores" USING btree ("slug","day","bestScore");