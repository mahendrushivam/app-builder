-- ════════════════════════════════════════════════════════════════════════════
-- 0004 · Review decisions on the M1 schema (hand-written)
--
--   1. system_default: a non-human user that maintenance jobs/scripts act as.
--   2. Version retention: prune_connector_versions(interval) deletes versions
--      older than the retention window (VERSION_RETENTION_DAYS, default 7,
--      passed in by the app), ALWAYS keeping each connector's head version.
--      Only system users may run it.
--   3. purge_connector(): only the connector's creator may purge its history.
--   4. Download/activity rows keep their version number after the version is
--      pruned, so the composite FKs (dropped in 0003) are replaced by
--      insert-time validation.
--
-- New SQLSTATEs: AB005 purge by non-creator · AB006 prune by non-system actor
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. System user ──────────────────────────────────────────────────────────
-- '!' is not a valid bcrypt hash, so no password can match; /login also
-- rejects is_system users explicitly. A plain INSERT (no ON CONFLICT) makes
-- the migration fail loudly if a human already registered this username,
-- instead of silently turning their account into the system actor.
INSERT INTO users (username, password_hash, is_system)
VALUES ('system_default', '!', true);
--> statement-breakpoint

-- ── 2. Retention ────────────────────────────────────────────────────────────

-- Append-only guard, now with a narrow "prune" mode: only DELETE, only on
-- connector_versions, and never the head version.
CREATE OR REPLACE FUNCTION forbid_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE')
     AND current_setting('app.allow_history_purge', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NULL END;
  END IF;

  IF TG_OP = 'DELETE'
     AND TG_TABLE_NAME = 'connector_versions'
     AND current_setting('app.allow_version_prune', true) = 'on' THEN
    IF EXISTS (SELECT 1 FROM connectors
                WHERE id = OLD.connector_id AND current_version = OLD.version) THEN
      RAISE EXCEPTION 'the current version (v%) of connector % can never be pruned',
        OLD.version, OLD.connector_id
        USING ERRCODE = 'AB002';
    END IF;
    RETURN OLD;
  END IF;

  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'AB002',
          HINT = 'History is removed only by prune_connector_versions() (retention) or purge_connector() (creator).';
END;
$$;
--> statement-breakpoint

CREATE FUNCTION prune_connector_versions(p_retention interval) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  actor  integer := NULLIF(current_setting('app.user_id', true), '')::integer;
  pruned integer;
BEGIN
  IF p_retention IS NULL OR p_retention <= interval '0' THEN
    RAISE EXCEPTION 'retention must be a positive interval, got %', p_retention
      USING ERRCODE = '22023'; -- invalid_parameter_value
  END IF;

  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE id = actor AND is_system) THEN
    RAISE EXCEPTION 'version retention can only be run by a system user'
      USING ERRCODE = 'AB006',
            HINT = 'Run it via withSystemActor() (acts as system_default).';
  END IF;

  -- Several API instances may schedule the job; only one runs at a time.
  IF NOT pg_try_advisory_xact_lock(hashtext('prune_connector_versions')) THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.allow_version_prune', 'on', true);

  DELETE FROM connector_versions v
   USING connectors c
   WHERE v.connector_id = c.id
     AND v.created_at < now() - p_retention
     AND v.version < c.current_version;   -- head version is always kept
  GET DIAGNOSTICS pruned = ROW_COUNT;

  PERFORM set_config('app.allow_version_prune', 'off', true);
  RETURN pruned;
END;
$$;
--> statement-breakpoint

-- ── 3. Creator-only purge ───────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION purge_connector(p_connector_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  actor   integer := NULLIF(current_setting('app.user_id', true), '')::integer;
  creator integer;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'purge_connector requires an actor'
      USING ERRCODE = 'AB001',
            HINT = 'Run it inside withActor() as the connector''s creator.';
  END IF;

  SELECT created_by INTO creator FROM connectors WHERE id = p_connector_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector % does not exist', p_connector_id USING ERRCODE = 'AB004';
  END IF;

  IF creator <> actor THEN
    RAISE EXCEPTION 'only the creator of connector % can purge its history', p_connector_id
      USING ERRCODE = 'AB005';
  END IF;

  PERFORM set_config('app.allow_history_purge', 'on', true);
  DELETE FROM activity_events     WHERE connector_id = p_connector_id;
  DELETE FROM connector_downloads WHERE connector_id = p_connector_id;
  DELETE FROM connector_versions  WHERE connector_id = p_connector_id;
  DELETE FROM connectors          WHERE id = p_connector_id; -- parameters cascade
  PERFORM set_config('app.allow_history_purge', 'off', true);
END;
$$;
--> statement-breakpoint

-- ── 4. Insert-time validation of version references ─────────────────────────

CREATE FUNCTION validate_version_reference() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM connector_versions
     WHERE connector_id = NEW.connector_id AND version = NEW.version
  ) THEN
    RAISE EXCEPTION 'version % of connector % does not exist', NEW.version, NEW.connector_id
      USING ERRCODE = '23503'; -- foreign_key_violation, same as the FK it replaces
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER connector_downloads_validate_version
  BEFORE INSERT ON connector_downloads
  FOR EACH ROW EXECUTE FUNCTION validate_version_reference();
--> statement-breakpoint

CREATE TRIGGER activity_events_validate_version
  BEFORE INSERT ON activity_events
  FOR EACH ROW EXECUTE FUNCTION validate_version_reference();
