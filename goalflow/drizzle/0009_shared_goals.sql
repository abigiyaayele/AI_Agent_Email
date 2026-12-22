ALTER TYPE "public"."goal_category" ADD VALUE 'faith' BEFORE 'other';--> statement-breakpoint
CREATE TABLE "goal_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goal_id" uuid NOT NULL,
	"invited_by" uuid NOT NULL,
	"kind" text NOT NULL,
	"invitee_user_id" uuid,
	"invitee_email" text,
	"role" text DEFAULT 'member' NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"max_uses" integer DEFAULT 1 NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_by" uuid,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goal_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goal_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"invited_by" uuid,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "kind" text DEFAULT 'personal' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "icon" text DEFAULT 'target' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "color" text DEFAULT 'teal' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "purpose" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "success_criteria" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "visibility" text DEFAULT 'everyone' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_invitee_user_id_users_id_fk" FOREIGN KEY ("invitee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_participants" ADD CONSTRAINT "goal_participants_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_participants" ADD CONSTRAINT "goal_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_participants" ADD CONSTRAINT "goal_participants_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goal_invitations_token_idx" ON "goal_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "goal_invitations_goal_idx" ON "goal_invitations" USING btree ("goal_id","status");--> statement-breakpoint
CREATE INDEX "goal_invitations_user_idx" ON "goal_invitations" USING btree ("invitee_user_id","status");--> statement-breakpoint
CREATE INDEX "goal_invitations_email_idx" ON "goal_invitations" USING btree ("invitee_email","status");--> statement-breakpoint
CREATE UNIQUE INDEX "goal_participants_goal_user_idx" ON "goal_participants" USING btree ("goal_id","user_id");--> statement-breakpoint
CREATE INDEX "goal_participants_user_idx" ON "goal_participants" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "goal_participants_one_owner_idx" ON "goal_participants" USING btree ("goal_id") WHERE "goal_participants"."role" = 'owner' and "goal_participants"."status" = 'active';--> statement-breakpoint
-- Value checks (the app validates too; these keep bad rows out whatever writes them).
ALTER TABLE "goals" ADD CONSTRAINT "goals_kind_valid" CHECK ("kind" IN ('personal', 'shared', 'couple'));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_visibility_valid" CHECK ("visibility" IN ('everyone', 'summary'));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_icon_valid" CHECK ("icon" IN ('target', 'heart', 'piggy-bank', 'book', 'dumbbell', 'briefcase', 'graduation-cap', 'plane', 'home', 'sparkles', 'code', 'sun'));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_color_valid" CHECK ("color" IN ('teal', 'blue', 'violet', 'rose', 'amber', 'green'));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_story_length" CHECK (char_length("purpose") <= 2000 AND char_length("success_criteria") <= 2000);--> statement-breakpoint
-- Shared and couple goals stand on their own: no parent goal and no roll-up from child goals.
ALTER TABLE "goals" ADD CONSTRAINT "goals_shared_is_root" CHECK ("kind" = 'personal' OR "parent_id" IS NULL);--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_shared_metric" CHECK ("kind" = 'personal' OR "metric_type" <> 'children');--> statement-breakpoint
ALTER TABLE "goal_participants" ADD CONSTRAINT "goal_participants_role_valid" CHECK ("role" IN ('owner', 'admin', 'member'));--> statement-breakpoint
ALTER TABLE "goal_participants" ADD CONSTRAINT "goal_participants_status_valid" CHECK ("status" IN ('active', 'left', 'removed'));--> statement-breakpoint
ALTER TABLE "goal_participants" ADD CONSTRAINT "goal_participants_left_at" CHECK (("status" = 'active') = ("left_at" IS NULL));--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_kind_valid" CHECK ("kind" IN ('direct', 'link'));--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_role_valid" CHECK ("role" IN ('admin', 'member'));--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_status_valid" CHECK ("status" IN ('pending', 'accepted', 'declined', 'revoked'));--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_uses_valid" CHECK ("max_uses" BETWEEN 1 AND 100 AND "uses" BETWEEN 0 AND "max_uses");--> statement-breakpoint
-- A direct invite names one person and works once; a link names nobody and only ever grants "member".
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_shape" CHECK (
  ("kind" = 'direct' AND ("invitee_user_id" IS NOT NULL OR "invitee_email" IS NOT NULL) AND "max_uses" = 1)
  OR ("kind" = 'link' AND "invitee_user_id" IS NULL AND "invitee_email" IS NULL AND "role" = 'member')
);--> statement-breakpoint
ALTER TABLE "goal_invitations" ADD CONSTRAINT "goal_invitations_email_lower" CHECK ("invitee_email" IS NULL OR ("invitee_email" = lower("invitee_email") AND char_length("invitee_email") <= 320));--> statement-breakpoint
-- A goal may not sit under a shared or couple goal.
CREATE OR REPLACE FUNCTION goalflow_check_goal_parent_kind() RETURNS trigger AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND EXISTS (SELECT 1 FROM goals WHERE id = NEW.parent_id AND kind <> 'personal') THEN
    RAISE EXCEPTION 'a shared goal cannot have child goals' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER goals_parent_kind_guard BEFORE INSERT OR UPDATE OF parent_id ON goals
  FOR EACH ROW EXECUTE FUNCTION goalflow_check_goal_parent_kind();--> statement-breakpoint
-- A task may link to a goal its person owns or actively takes part in.
CREATE OR REPLACE FUNCTION goalflow_check_task_goal() RETURNS trigger AS $$
BEGIN
  IF NEW.goal_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM goals WHERE id = NEW.goal_id AND user_id = NEW.user_id) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM goal_participants WHERE goal_id = NEW.goal_id AND user_id = NEW.user_id AND status = 'active') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'task linked to a goal its owner cannot access' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER tasks_goal_access_guard BEFORE INSERT OR UPDATE OF goal_id, user_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION goalflow_check_task_goal();--> statement-breakpoint
-- Row-level security for shared goals (defence in depth, see 0001_guards_and_rls.sql). Active
-- participants may read a shared goal and its milestones, tasks and progress history. The helper is
-- SECURITY DEFINER so policies do not recurse through goal_participants' own policy.
CREATE OR REPLACE FUNCTION goalflow_is_participant(g uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM goal_participants
    WHERE goal_id = g AND status = 'active' AND user_id = nullif(current_setting('app.user_id', true), '')::uuid
  )
$$;--> statement-breakpoint
CREATE POLICY goals_participant_read ON goals FOR SELECT USING (goalflow_is_participant(id));--> statement-breakpoint
CREATE POLICY goal_milestones_participant_read ON goal_milestones FOR SELECT USING (goalflow_is_participant(goal_id));--> statement-breakpoint
CREATE POLICY progress_snapshots_participant_read ON progress_snapshots FOR SELECT USING (goalflow_is_participant(goal_id));--> statement-breakpoint
CREATE POLICY tasks_participant_read ON tasks FOR SELECT USING (goal_id IS NOT NULL AND goalflow_is_participant(goal_id));--> statement-breakpoint
ALTER TABLE "goal_participants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goal_participants_read ON goal_participants FOR SELECT USING (goalflow_is_participant(goal_id));--> statement-breakpoint
ALTER TABLE "goal_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goal_invitations_read ON goal_invitations FOR SELECT USING (
  invited_by = nullif(current_setting('app.user_id', true), '')::uuid
  OR invitee_user_id = nullif(current_setting('app.user_id', true), '')::uuid
);
