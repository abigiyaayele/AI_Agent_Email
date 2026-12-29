CREATE TABLE "travel_destinations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"household_id" uuid,
	"name" text NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"emoji" text DEFAULT '✈️' NOT NULL,
	"image_url" text,
	"status" text DEFAULT 'dream' NOT NULL,
	"best_time" text DEFAULT '' NOT NULL,
	"estimated_cost" numeric(14, 2),
	"currency" text DEFAULT 'ETB' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"visited_on" date,
	"savings_goal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trip_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"date" date,
	"time" text,
	"location" text DEFAULT '' NOT NULL,
	"cost" numeric(14, 2),
	"expires_on" date,
	"done" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"household_id" uuid,
	"destination_id" uuid,
	"title" text NOT NULL,
	"emoji" text DEFAULT '✈️' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"travelers" integer DEFAULT 1 NOT NULL,
	"currency" text DEFAULT 'ETB' NOT NULL,
	"budget" numeric(14, 2),
	"notes" text DEFAULT '' NOT NULL,
	"savings_goal_id" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "money_transactions" ADD COLUMN "trip_id" uuid;--> statement-breakpoint
ALTER TABLE "travel_destinations" ADD CONSTRAINT "travel_destinations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_destinations" ADD CONSTRAINT "travel_destinations_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_destinations" ADD CONSTRAINT "travel_destinations_savings_goal_id_savings_goals_id_fk" FOREIGN KEY ("savings_goal_id") REFERENCES "public"."savings_goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_items" ADD CONSTRAINT "trip_items_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_destination_id_travel_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."travel_destinations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_savings_goal_id_savings_goals_id_fk" FOREIGN KEY ("savings_goal_id") REFERENCES "public"."savings_goals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "travel_destinations_user_idx" ON "travel_destinations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "travel_destinations_household_idx" ON "travel_destinations" USING btree ("household_id");--> statement-breakpoint
CREATE INDEX "trip_items_trip_idx" ON "trip_items" USING btree ("trip_id","kind");--> statement-breakpoint
CREATE INDEX "trips_user_idx" ON "trips" USING btree ("user_id","start_date");--> statement-breakpoint
CREATE INDEX "trips_household_idx" ON "trips" USING btree ("household_id");--> statement-breakpoint
ALTER TABLE "money_transactions" ADD CONSTRAINT "money_transactions_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "money_transactions_trip_idx" ON "money_transactions" USING btree ("trip_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION goalflow_can_see_trip(t uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM trips
    WHERE id = t AND (user_id = nullif(current_setting('app.user_id', true), '')::uuid OR (household_id IS NOT NULL AND goalflow_in_household(household_id)))
  )
$$;--> statement-breakpoint
ALTER TABLE "travel_destinations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY travel_destinations_owner_or_household ON "travel_destinations" USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid OR (household_id IS NOT NULL AND goalflow_in_household(household_id)));--> statement-breakpoint
ALTER TABLE "trips" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY trips_owner_or_household ON "trips" USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid OR (household_id IS NOT NULL AND goalflow_in_household(household_id)));--> statement-breakpoint
ALTER TABLE "trip_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY trip_items_trip ON "trip_items" USING (goalflow_can_see_trip(trip_id));
