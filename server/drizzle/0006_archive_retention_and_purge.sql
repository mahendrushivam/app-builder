-- ════════════════════════════════════════════════════════════════════════════
-- 0006 · Review-2 decisions (hand-written)
--
--   1. Retention window: default 7 days, MAX 14 (enforced here and in the app).
--   2. Retention ARCHIVES versions instead of deleting them: the config
--      content is dropped, while the entry stays with its download count frozen.
--      Replaces prune_connector_versions() from 0004.
--   3. purge_connector(): the creator OR a system user (system_default).
--
-- New SQLSTATE: AB007 version is archived (content no longer available).
-- ════════════════════════════════════════════════════════════════════════════

-- Real FKs are back (0005), so the insert-time existence checks from 0004 go.
DROP TRIGGER connector_downloads_validate_version ON connector_downloads;
--> statement-breakpoint
DROP TRIGGER activity_events_validate_version ON activity_events;
--> statement-breakpoint
DROP FUNCTION validate_version_reference();
--> statement-breakpoint
DROP FUNCTION prune_connector_versions(interval);
--> statement-breakpoint

-- A download packages a version's content, so an archived version (no
-- content) can't be downloaded. Activity events may still reference one.
CREATE FUNCTION reject_download_of_archived_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM connector_versions
              WHERE connector_id = NEW.connector_id AND version = NEW.version
                AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'version % of connector % is archived and cannot be downloaded',
      NEW.version, NEW.connector_id
      USING ERRCODE = 'AB007';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER connector_downloads_reject_archived
  BEFORE INSERT ON connector_downloads
  FOR EACH ROW EXECUTE FUNCTION reject_download_of_archived_version();
--> statement-breakpoint

-- ── Append-only guard: DELETE only via purge; UPDATE only active → archived ──

CREATE OR REPLACE FUNCTION forbid_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE')
     AND current_setting('app.allow_history_purge', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NULL END;
  END IF;

  -- Archive mode (set by archive_connector_versions): the one permitted
  -- UPDATE. It may only drop content and stamp archive metadata; the
  -- content/metadata consistency itself is enforced by CHECK constraints.
  IF TG_OP = 'UPDATE'
     AND TG_TABLE_NAME = 'connector_versions'
     AND current_setting('app.allow_version_archive', true) = 'on' THEN
    IF OLD.archived_at IS NOT NULL OR NEW.archived_at IS NULL THEN
      RAISE EXCEPTION 'a connector version can only go from active to archived'
        USING ERRCODE = 'AB002';
    END IF;
    IF EXISTS (SELECT 1 FROM connectors
                WHERE id = OLD.connector_id AND current_version = OLD.version) THEN
      RAISE EXCEPTION 'the current version (v%) of connector % can never be archived',
        OLD.version, OLD.connector_id
        USING ERRCODE = 'AB002';
    END IF;
    IF (NEW.id, NEW.connector_id, NEW.version, NEW.parent_version, NEW.change_kind,
        NEW.restored_from_version, NEW.config_hash, NEW.changed_fields, NEW.change_note,
        NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.connector_id, OLD.version, OLD.parent_version, OLD.change_kind,
        OLD.restored_from_version, OLD.config_hash, OLD.changed_fields, OLD.change_note,
        OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'archiving may only drop a version''s content, not rewrite its history'
        USING ERRCODE = 'AB002';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'AB002',
          HINT = 'Versions are archived by archive_connector_versions() (retention) and removed only by purge_connector().';
END;
$$;
--> statement-breakpoint

-- ── Retention: archive (not delete) versions older than the window ──────────

CREATE FUNCTION archive_connector_versions(p_retention interval) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  actor    integer := NULLIF(current_setting('app.user_id', true), '')::integer;
  archived integer;
BEGIN
  IF p_retention IS NULL OR p_retention <= interval '0' OR p_retention > interval '14 days' THEN
    RAISE EXCEPTION 'retention must be greater than 0 and at most 14 days, got %', p_retention
      USING ERRCODE = '22023'; -- invalid_parameter_value
  END IF;

  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE id = actor AND is_system) THEN
    RAISE EXCEPTION 'version retention can only be run by a system user'
      USING ERRCODE = 'AB006',
            HINT = 'Run it via withSystemActor() (acts as system_default).';
  END IF;

  -- Several API instances may schedule the job; only one runs at a time.
  IF NOT pg_try_advisory_xact_lock(hashtext('archive_connector_versions')) THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.allow_version_archive', 'on', true);

  UPDATE connector_versions v
     SET archived_at    = now(),
         archived_by    = actor,
         download_count = (SELECT count(*) FROM connector_downloads d
                            WHERE d.connector_id = v.connector_id AND d.version = v.version),
         name = NULL, description = NULL, connector_type = NULL,
         endpoint = NULL, parameters = NULL
    FROM connectors c
   WHERE v.connector_id = c.id
     AND v.archived_at IS NULL
     AND v.created_at < now() - p_retention
     AND v.version < c.current_version;   -- head version is always kept
  GET DIAGNOSTICS archived = ROW_COUNT;

  PERFORM set_config('app.allow_version_archive', 'off', true);
  RETURN archived;
END;
$$;
--> statement-breakpoint

-- ── Restore: archived versions have no content to restore ──────────────────

CREATE OR REPLACE FUNCTION restore_connector_version(p_connector_id uuid, p_version integer)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v              connector_versions%ROWTYPE;
  secrets_by_id  jsonb;
  secrets_by_key jsonb;
BEGIN
  PERFORM 1 FROM connectors WHERE id = p_connector_id AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector % does not exist or is deleted', p_connector_id
      USING ERRCODE = 'AB004';
  END IF;

  SELECT * INTO v FROM connector_versions
   WHERE connector_id = p_connector_id AND version = p_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'version % of connector % not found', p_version, p_connector_id
      USING ERRCODE = 'AB003';
  END IF;
  IF v.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'version % of connector % is archived; its content is no longer available',
      p_version, p_connector_id
      USING ERRCODE = 'AB007';
  END IF;

  PERFORM set_config('app.restore_from', p_connector_id::text || ':' || p_version, true);

  SELECT COALESCE(jsonb_object_agg(id::text, secret_ciphertext), '{}'::jsonb),
         COALESCE(jsonb_object_agg(key, secret_ciphertext), '{}'::jsonb)
    INTO secrets_by_id, secrets_by_key
    FROM connector_parameters
   WHERE connector_id = p_connector_id AND secret_ciphertext IS NOT NULL;

  UPDATE connectors
     SET name = v.name, description = v.description,
         connector_type = v.connector_type, endpoint = v.endpoint
   WHERE id = p_connector_id;

  DELETE FROM connector_parameters WHERE connector_id = p_connector_id;

  INSERT INTO connector_parameters (id, connector_id, position, key, type, required, value, secret_ciphertext)
  SELECT (e->>'id')::uuid,
         p_connector_id,
         (t.ord - 1)::integer,
         e->>'key',
         (e->>'type')::parameter_type,
         (e->>'required')::boolean,
         CASE WHEN e->>'type' = 'secret' THEN NULL ELSE COALESCE(e->>'value', '') END,
         CASE WHEN e->>'type' = 'secret'
              THEN COALESCE(secrets_by_id->>(e->>'id'), secrets_by_key->>(e->>'key')) END
    FROM jsonb_array_elements(v.parameters) WITH ORDINALITY AS t(e, ord);
END;
$$;
--> statement-breakpoint

-- ── Purge: the creator, or a system user (e.g. when the creator has left) ───

CREATE OR REPLACE FUNCTION purge_connector(p_connector_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  actor   integer := NULLIF(current_setting('app.user_id', true), '')::integer;
  creator integer;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'purge_connector requires an actor'
      USING ERRCODE = 'AB001',
            HINT = 'Run it inside withActor() as the creator, or withSystemActor().';
  END IF;

  SELECT created_by INTO creator FROM connectors WHERE id = p_connector_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector % does not exist', p_connector_id USING ERRCODE = 'AB004';
  END IF;

  IF creator <> actor AND NOT EXISTS (SELECT 1 FROM users WHERE id = actor AND is_system) THEN
    RAISE EXCEPTION 'only the creator of connector % or a system user can purge it', p_connector_id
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
