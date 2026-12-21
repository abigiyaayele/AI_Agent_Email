ALTER TABLE "user_preferences" ADD COLUMN "ai_share_journal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_suggestions" DROP CONSTRAINT "ai_suggestions_kind_valid";--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_kind_valid" CHECK ("kind" IN ('goal_plan', 'tasks', 'day_plan', 'reschedule', 'habit_checkin'));
