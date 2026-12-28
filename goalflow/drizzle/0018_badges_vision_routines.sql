CREATE TABLE "year_visions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"word" text DEFAULT '' NOT NULL,
	"intention" text DEFAULT '' NOT NULL,
	"color" text DEFAULT 'violet' NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "routine" text DEFAULT 'anytime' NOT NULL;--> statement-breakpoint
ALTER TABLE "year_visions" ADD CONSTRAINT "year_visions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "year_visions_user_year_idx" ON "year_visions" USING btree ("user_id","year");