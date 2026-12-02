CREATE TYPE "public"."script_language" AS ENUM('python', 'javascript');--> statement-breakpoint
CREATE TABLE "connector_scripts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connector_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"filename" varchar(100) NOT NULL,
	"language" "script_language" NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_scripts_position_non_negative" CHECK ("connector_scripts"."position" >= 0),
	CONSTRAINT "connector_scripts_filename_safe" CHECK ("connector_scripts"."filename" ~ '^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(py|js|mjs)$'),
	CONSTRAINT "connector_scripts_language_matches_extension" CHECK (("connector_scripts"."language" = 'python') = ("connector_scripts"."filename" ~ '\.py$')),
	CONSTRAINT "connector_scripts_content_size" CHECK (octet_length("connector_scripts"."content") <= 65536)
);
--> statement-breakpoint
ALTER TABLE "connector_versions" ADD COLUMN "scripts" jsonb;--> statement-breakpoint
ALTER TABLE "connector_scripts" ADD CONSTRAINT "connector_scripts_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connector_scripts_filename_unique" ON "connector_scripts" USING btree ("connector_id",lower("filename"));