-- Retention now ARCHIVES versions instead of deleting them (review 2), so
-- downloads/activity get real FKs again (added below). Migration 0004's
-- retention could have DELETED versions; if any row still references one,
-- stop here with an actionable message instead of a generic FK error.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM connector_downloads d
     WHERE NOT EXISTS (SELECT 1 FROM connector_versions v
                        WHERE v.connector_id = d.connector_id AND v.version = d.version)
  ) OR EXISTS (
    SELECT 1 FROM activity_events a
     WHERE a.version IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM connector_versions v
                        WHERE v.connector_id = a.connector_id AND v.version = a.version)
  ) THEN
    RAISE EXCEPTION 'Rows reference connector versions deleted by the 0004 retention job; '
      'restore those versions (or remove the rows via purge_connector) before migrating.';
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE "connector_versions" DROP CONSTRAINT "connector_versions_parameters_is_array";--> statement-breakpoint
DROP INDEX "connector_versions_retention_idx";--> statement-breakpoint
ALTER TABLE "connector_versions" ALTER COLUMN "name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_versions" ALTER COLUMN "description" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_versions" ALTER COLUMN "connector_type" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_versions" ALTER COLUMN "endpoint" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_versions" ALTER COLUMN "parameters" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD COLUMN "archived_by" integer;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD COLUMN "download_count" integer;--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_version_fk" FOREIGN KEY ("connector_id","version") REFERENCES "public"."connector_versions"("connector_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_downloads" ADD CONSTRAINT "connector_downloads_version_fk" FOREIGN KEY ("connector_id","version") REFERENCES "public"."connector_versions"("connector_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_versions_retention_idx" ON "connector_versions" USING btree ("created_at") WHERE "connector_versions"."archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_archive_metadata" CHECK (("connector_versions"."archived_at" IS NULL) = ("connector_versions"."archived_by" IS NULL)
          AND ("connector_versions"."archived_at" IS NULL) = ("connector_versions"."download_count" IS NULL)
          AND ("connector_versions"."download_count" IS NULL OR "connector_versions"."download_count" >= 0));--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_content_iff_active" CHECK (("connector_versions"."archived_at" IS NULL) = ("connector_versions"."name" IS NOT NULL AND "connector_versions"."description" IS NOT NULL
          AND "connector_versions"."connector_type" IS NOT NULL AND "connector_versions"."endpoint" IS NOT NULL AND "connector_versions"."parameters" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_parameters_is_array" CHECK ("connector_versions"."parameters" IS NULL OR jsonb_typeof("connector_versions"."parameters") = 'array');