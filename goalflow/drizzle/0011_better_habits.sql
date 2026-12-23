ALTER TYPE "public"."reminder_kind" ADD VALUE 'habit';--> statement-breakpoint
DROP INDEX "reminders_system_kind_idx";--> statement-breakpoint
ALTER TABLE "habit_checkins" ADD COLUMN "value" double precision;--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "kind" text DEFAULT 'build' NOT NULL;--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "measure" text DEFAULT 'check' NOT NULL;--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "target" double precision;--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "habits" ADD COLUMN "reminder_time" text;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "habit_id" uuid;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_habit_id_habits_id_fk" FOREIGN KEY ("habit_id") REFERENCES "public"."habits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reminders_habit_idx" ON "reminders" USING btree ("habit_id") WHERE "reminders"."habit_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reminders_system_kind_idx" ON "reminders" USING btree ("user_id","kind") WHERE "reminders"."task_id" is null and "reminders"."goal_id" is null and "reminders"."habit_id" is null and "reminders"."kind" <> 'custom';--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_kind_valid" CHECK ("kind" IN ('build', 'quit'));--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_measure_valid" CHECK ("measure" IN ('check', 'amount', 'duration'));--> statement-breakpoint
-- Amount and duration habits need a target (or, for habits to quit, a limit that may be 0); check habits have none.
ALTER TABLE "habits" ADD CONSTRAINT "habits_target_valid" CHECK (
  ("measure" = 'check' AND "target" IS NULL)
  OR ("measure" <> 'check' AND "target" IS NOT NULL AND "target" <= 100000 AND ("target" > 0 OR ("kind" = 'quit' AND "target" = 0)))
);--> statement-breakpoint
-- A habit to quit is judged day by day, so it can't be "N times a week".
ALTER TABLE "habits" ADD CONSTRAINT "habits_quit_frequency" CHECK ("kind" = 'build' OR "frequency" <> 'weekly');--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_unit_length" CHECK (char_length("unit") <= 30);--> statement-breakpoint
ALTER TABLE "habits" ADD CONSTRAINT "habits_reminder_time_valid" CHECK ("reminder_time" IS NULL OR "reminder_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');--> statement-breakpoint
ALTER TABLE "habit_checkins" ADD CONSTRAINT "habit_checkins_value_range" CHECK ("value" IS NULL OR ("value" >= 0 AND "value" <= 1000000));--> statement-breakpoint
-- A habit reminder must belong to the same user as its habit.
CREATE OR REPLACE FUNCTION goalflow_check_reminder_habit() RETURNS trigger AS $$
BEGIN
  IF NEW.habit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM habits WHERE id = NEW.habit_id AND user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'habit belongs to another user' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER reminders_habit_owner_guard BEFORE INSERT OR UPDATE OF habit_id, user_id ON reminders
  FOR EACH ROW EXECUTE FUNCTION goalflow_check_reminder_habit();
