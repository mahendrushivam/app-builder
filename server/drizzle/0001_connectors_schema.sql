CREATE TYPE "public"."connector_type" AS ENUM('rest_api', 'rss_atom', 'webhook', 'csv_file', 'custom');--> statement-breakpoint
CREATE TYPE "public"."download_format" AS ENUM('zip', 'json');--> statement-breakpoint
CREATE TYPE "public"."parameter_type" AS ENUM('string', 'number', 'boolean', 'secret');--> statement-breakpoint
CREATE TYPE "public"."version_change_kind" AS ENUM('create', 'update', 'restore', 'import');--> statement-breakpoint
CREATE TABLE "activity_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "activity_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"connector_id" uuid NOT NULL,
	"user_id" integer NOT NULL,
	"action" text NOT NULL,
	"version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connector_downloads" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "connector_downloads_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"connector_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"user_id" integer NOT NULL,
	"format" "download_format" NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_downloads_size_non_negative" CHECK ("connector_downloads"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "connector_parameters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connector_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"key" varchar(128) DEFAULT '' NOT NULL,
	"type" "parameter_type" DEFAULT 'string' NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"value" text,
	"secret_ciphertext" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_parameters_position_non_negative" CHECK ("connector_parameters"."position" >= 0),
	CONSTRAINT "connector_parameters_secret_storage" CHECK (CASE WHEN "connector_parameters"."type" = 'secret'
            THEN "connector_parameters"."value" IS NULL
            ELSE "connector_parameters"."value" IS NOT NULL AND "connector_parameters"."secret_ciphertext" IS NULL END)
);
--> statement-breakpoint
CREATE TABLE "connector_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connector_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"parent_version" integer,
	"change_kind" "version_change_kind" NOT NULL,
	"restored_from_version" integer,
	"name" varchar(120) NOT NULL,
	"description" text NOT NULL,
	"connector_type" "connector_type" NOT NULL,
	"endpoint" text NOT NULL,
	"parameters" jsonb NOT NULL,
	"config_hash" varchar(64) NOT NULL,
	"changed_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"change_note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_versions_connector_version_unique" UNIQUE("connector_id","version"),
	CONSTRAINT "connector_versions_version_positive" CHECK ("connector_versions"."version" >= 1),
	CONSTRAINT "connector_versions_parent_is_previous" CHECK (("connector_versions"."version" = 1 AND "connector_versions"."parent_version" IS NULL) OR "connector_versions"."parent_version" = "connector_versions"."version" - 1),
	CONSTRAINT "connector_versions_restore_consistency" CHECK (("connector_versions"."change_kind" = 'restore') = ("connector_versions"."restored_from_version" IS NOT NULL)
          AND ("connector_versions"."restored_from_version" IS NULL OR "connector_versions"."restored_from_version" < "connector_versions"."version")),
	CONSTRAINT "connector_versions_parameters_is_array" CHECK (jsonb_typeof("connector_versions"."parameters") = 'array')
);
--> statement-breakpoint
CREATE TABLE "connectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"connector_type" "connector_type" NOT NULL,
	"endpoint" text DEFAULT '' NOT NULL,
	"current_version" integer DEFAULT 0 NOT NULL,
	"created_by" integer NOT NULL,
	"updated_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" integer,
	"import_key" varchar(64),
	CONSTRAINT "connectors_import_key_unique" UNIQUE("import_key"),
	CONSTRAINT "connectors_name_not_blank" CHECK (btrim("connectors"."name") <> ''),
	CONSTRAINT "connectors_current_version_non_negative" CHECK ("connectors"."current_version" >= 0),
	CONSTRAINT "connectors_deleted_consistency" CHECK (("connectors"."deleted_at" IS NULL) = ("connectors"."deleted_by" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_version_fk" FOREIGN KEY ("connector_id","version") REFERENCES "public"."connector_versions"("connector_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_downloads" ADD CONSTRAINT "connector_downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_downloads" ADD CONSTRAINT "connector_downloads_version_fk" FOREIGN KEY ("connector_id","version") REFERENCES "public"."connector_versions"("connector_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_parameters" ADD CONSTRAINT "connector_parameters_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_events_connector_created_idx" ON "activity_events" USING btree ("connector_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "connector_downloads_connector_created_idx" ON "connector_downloads" USING btree ("connector_id","created_at");--> statement-breakpoint
CREATE INDEX "connector_downloads_created_idx" ON "connector_downloads" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "connector_versions_created_at_idx" ON "connector_versions" USING btree ("connector_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "connectors_live_updated_idx" ON "connectors" USING btree ("updated_at" DESC NULLS LAST) WHERE "connectors"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "connectors_live_type_updated_idx" ON "connectors" USING btree ("connector_type","updated_at" DESC NULLS LAST) WHERE "connectors"."deleted_at" IS NULL;