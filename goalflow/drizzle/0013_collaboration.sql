CREATE TABLE "goal_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goal_id" uuid NOT NULL,
	"actor_id" uuid,
	"kind" text NOT NULL,
	"subject_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goal_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goal_id" uuid NOT NULL,
	"activity_id" uuid,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"is_cheer" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goal_reactions" (
	"activity_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goal_reactions_activity_id_user_id_emoji_pk" PRIMARY KEY("activity_id","user_id","emoji")
);
--> statement-breakpoint
ALTER TABLE "goal_activities" ADD CONSTRAINT "goal_activities_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_activities" ADD CONSTRAINT "goal_activities_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_comments" ADD CONSTRAINT "goal_comments_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_comments" ADD CONSTRAINT "goal_comments_activity_id_goal_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."goal_activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_comments" ADD CONSTRAINT "goal_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_reactions" ADD CONSTRAINT "goal_reactions_activity_id_goal_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."goal_activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_reactions" ADD CONSTRAINT "goal_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goal_activities_goal_idx" ON "goal_activities" USING btree ("goal_id","created_at");--> statement-breakpoint
CREATE INDEX "goal_activities_subject_idx" ON "goal_activities" USING btree ("subject_id","actor_id","kind");--> statement-breakpoint
CREATE INDEX "goal_comments_goal_idx" ON "goal_comments" USING btree ("goal_id","created_at");--> statement-breakpoint
CREATE INDEX "goal_comments_activity_idx" ON "goal_comments" USING btree ("activity_id");--> statement-breakpoint
ALTER TABLE "goal_activities" ADD CONSTRAINT "goal_activities_kind_valid" CHECK ("kind" IN ('task_added', 'task_completed', 'milestone_reached', 'progress_updated', 'participant_joined', 'participant_left', 'goal_completed'));--> statement-breakpoint
ALTER TABLE "goal_comments" ADD CONSTRAINT "goal_comments_body_valid" CHECK (char_length("body") BETWEEN 1 AND 1000);--> statement-breakpoint
ALTER TABLE "goal_reactions" ADD CONSTRAINT "goal_reactions_emoji_valid" CHECK ("emoji" IN ('👏', '❤️', '🔥', '🎉', '💪', '🙌'));--> statement-breakpoint
-- Row-level security (defence in depth, see 0001 and 0009): active participants read a goal's
-- feed; people write only their own comments and reactions.
ALTER TABLE "goal_activities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goal_activities_participant_read ON "goal_activities" FOR SELECT USING (goalflow_is_participant(goal_id));--> statement-breakpoint
ALTER TABLE "goal_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goal_comments_participant_read ON "goal_comments" FOR SELECT USING (goalflow_is_participant(goal_id));--> statement-breakpoint
CREATE POLICY goal_comments_author_write ON "goal_comments" FOR ALL USING (author_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (author_id = nullif(current_setting('app.user_id', true), '')::uuid AND goalflow_is_participant(goal_id));--> statement-breakpoint
ALTER TABLE "goal_reactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goal_reactions_participant_read ON "goal_reactions" FOR SELECT USING (EXISTS (SELECT 1 FROM goal_activities a WHERE a.id = activity_id AND goalflow_is_participant(a.goal_id)));--> statement-breakpoint
CREATE POLICY goal_reactions_own_write ON "goal_reactions" FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
