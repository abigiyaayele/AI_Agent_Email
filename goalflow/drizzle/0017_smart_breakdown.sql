ALTER TABLE "goal_milestones" ADD COLUMN "creator" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "size" double precision;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "size_unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "dates_fixed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "progress_value" double precision;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "priority" "priority" DEFAULT 'medium' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "plan_key" text;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "plan_settings" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "plan_generated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "plan_amount" double precision;--> statement-breakpoint
ALTER TABLE "goal_milestones" DROP CONSTRAINT IF EXISTS "goal_milestones_kind_valid";--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_kind_valid" CHECK ("kind" IN ('milestone', 'objective', 'item'));--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_size_positive" CHECK ("size" IS NULL OR "size" > 0);--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_progress_nonnegative" CHECK ("progress_value" IS NULL OR "progress_value" >= 0);
