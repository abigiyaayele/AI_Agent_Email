CREATE TABLE "habit_checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"habit_id" uuid NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "habits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"goal_id" uuid,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"frequency" text DEFAULT 'daily' NOT NULL,
	"days_of_week" integer[] DEFAULT '{1,2,3,4,5,6,7}'::integer[] NOT NULL,
	"times_per_week" integer DEFAULT 3 NOT NULL,
	"start_date" date NOT NULL,
	"archived_at" timestamp with time zone,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "habit_checkins" ADD CONSTRAINT "habit_checkins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "habit_checkins" ADD CONSTRAINT "habit_checkins_habit_id_habits_id_fk" FOREIGN KEY ("habit_id") REFERENCES "public"."habits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "habit_checkins_day_idx" ON "habit_checkins" USING btree ("habit_id","date");--> statement-breakpoint
CREATE INDEX "habit_checkins_user_idx" ON "habit_checkins" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "habits_user_idx" ON "habits" USING btree ("user_id","archived_at");--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_frequency_valid" CHECK ("frequency" IN ('daily', 'specific_days', 'weekly'));--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_times_per_week_range" CHECK ("times_per_week" BETWEEN 1 AND 7);--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_days_of_week_valid" CHECK (cardinality("days_of_week") > 0 AND "days_of_week" <@ ARRAY[1,2,3,4,5,6,7]);--> statement-breakpoint
-- A check-in must belong to the same user as its habit.
CREATE OR REPLACE FUNCTION goalflow_check_habit_checkin() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM habits WHERE id = NEW.habit_id AND user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'habit belongs to another user' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER habit_checkins_owner_guard BEFORE INSERT OR UPDATE ON habit_checkins
  FOR EACH ROW EXECUTE FUNCTION goalflow_check_habit_checkin();--> statement-breakpoint
-- Row-level security, same policy as every other user-owned table (see 0001_guards_and_rls.sql).
ALTER TABLE "habits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY habits_owner ON "habits" USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "habit_checkins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY habit_checkins_owner ON "habit_checkins" USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
