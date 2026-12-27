ALTER TABLE "habits" ADD COLUMN "emoji" text DEFAULT '✨' NOT NULL;--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "color" text DEFAULT 'orange' NOT NULL;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "mood" integer;