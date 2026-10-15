CREATE TABLE "telegram_chat_scores" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(80) NOT NULL,
	"chatInstance" varchar(32) NOT NULL,
	"telegramUserId" varchar(32) NOT NULL,
	"name" varchar(40) NOT NULL,
	"bestScore" integer NOT NULL,
	"plays" integer DEFAULT 1 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_chat_scores_player_idx" ON "telegram_chat_scores" USING btree ("slug","chatInstance","telegramUserId");--> statement-breakpoint
CREATE INDEX "telegram_chat_scores_board_idx" ON "telegram_chat_scores" USING btree ("slug","chatInstance","bestScore");