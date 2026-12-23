CREATE TABLE "collab_digest_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"goal_id" uuid,
	"event_kind" text NOT NULL,
	"fire_key" text NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"url" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid NOT NULL,
	"event_kind" text NOT NULL,
	"frequency" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_user_id_event_kind_pk" PRIMARY KEY("user_id","event_kind")
);
--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "kind" text DEFAULT 'milestone' NOT NULL;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "period_start" date;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "period_end" date;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "target_value" double precision;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD COLUMN "completed_by" uuid;--> statement-breakpoint
ALTER TABLE "goal_participants" ADD COLUMN "muted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "event_kind" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "push_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "collab_digest_items" ADD CONSTRAINT "collab_digest_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collab_digest_items" ADD CONSTRAINT "collab_digest_items_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "collab_digest_fire_key_idx" ON "collab_digest_items" USING btree ("fire_key");--> statement-breakpoint
CREATE INDEX "collab_digest_pending_idx" ON "collab_digest_items" USING btree ("user_id","created_at") WHERE "collab_digest_items"."sent_at" is null;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_push_after_idx" ON "notifications" USING btree ("push_after") WHERE "notifications"."push_after" is not null;--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_kind_valid" CHECK ("kind" IN ('milestone', 'objective'));--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_period_valid" CHECK (("period_start" IS NULL AND "period_end" IS NULL) OR ("period_start" IS NOT NULL AND "period_end" IS NOT NULL AND "period_end" >= "period_start"));--> statement-breakpoint
ALTER TABLE "goal_milestones" ADD CONSTRAINT "goal_milestones_objective_period" CHECK ("kind" <> 'objective' OR "period_start" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_event_valid" CHECK ("event_kind" IN ('invites', 'joined', 'assigned', 'milestone', 'goal_completed', 'task_completed', 'comments', 'reactions'));--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_frequency_valid" CHECK ("frequency" IN ('instant', 'digest', 'off'));--> statement-breakpoint
ALTER TABLE "collab_digest_items" ADD CONSTRAINT "collab_digest_items_event_valid" CHECK ("event_kind" IN ('invites', 'joined', 'assigned', 'milestone', 'goal_completed', 'task_completed', 'comments', 'reactions'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_event_kind_valid" CHECK ("event_kind" IS NULL OR "event_kind" IN ('invites', 'joined', 'assigned', 'milestone', 'goal_completed', 'task_completed', 'comments', 'reactions'));--> statement-breakpoint
-- Row-level security (defence in depth, see 0001): people see and change only their own
-- preferences and digest items.
ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY notification_preferences_own ON "notification_preferences" FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "collab_digest_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY collab_digest_items_own ON "collab_digest_items" FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
