ALTER TABLE "tasks" ADD COLUMN "assigned_by" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "joint_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "joint_mode" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "completed_by" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_goal_start_idx" ON "tasks" USING btree ("goal_id","scheduled_start");--> statement-breakpoint
CREATE INDEX "tasks_joint_idx" ON "tasks" USING btree ("joint_id") WHERE "tasks"."joint_id" is not null;--> statement-breakpoint
-- A joint task has both a joint id and a mode, or neither. (The goal can be gone: deleting a
-- shared goal unlinks its tasks, and each person keeps theirs.)
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_joint_shape" CHECK (("joint_id" IS NULL) = ("joint_mode" IS NULL) AND ("joint_mode" IS NULL OR "joint_mode" IN ('all', 'any')));
