CREATE TABLE "day_plan_prefs" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"work_start" text DEFAULT '09:00' NOT NULL,
	"work_end" text DEFAULT '18:00' NOT NULL,
	"default_minutes" integer DEFAULT 60 NOT NULL,
	"ics_url" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "day_plan_prefs" ADD CONSTRAINT "day_plan_prefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;