CREATE TABLE "ai_routine_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"routine" text NOT NULL,
	"local_date" date NOT NULL,
	"trigger" text DEFAULT 'schedule' NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"source" text,
	"conversation_id" uuid,
	"suggestion_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "ai_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "ai_morning_plan" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "ai_weekly_checkin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_routine_runs" ADD CONSTRAINT "ai_routine_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_routine_runs" ADD CONSTRAINT "ai_routine_runs_conversation_id_ai_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_routine_runs_scheduled_idx" ON "ai_routine_runs" USING btree ("user_id","routine","local_date") WHERE "ai_routine_runs"."trigger" = 'schedule';--> statement-breakpoint
CREATE INDEX "ai_routine_runs_user_idx" ON "ai_routine_runs" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "ai_routine_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ai_routine_runs_owner ON "ai_routine_runs" USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
