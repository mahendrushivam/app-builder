ALTER TABLE "activity_events" DROP CONSTRAINT "activity_events_version_fk";
--> statement-breakpoint
ALTER TABLE "connector_downloads" DROP CONSTRAINT "connector_downloads_version_fk";
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_downloads" ADD CONSTRAINT "connector_downloads_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_versions_retention_idx" ON "connector_versions" USING btree ("created_at");