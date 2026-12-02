-- ════════════════════════════════════════════════════════════════════════════
-- 0008 · Connector scripts are versioned configuration (Milestone 4)
--
-- Scripts (Python / JavaScript, edited in the UI with CodeMirror) are part of
-- a connector's config, so the same DB-level rules apply:
--   • any script change creates a version (deferred capture trigger);
--   • snapshots include them, restore brings them back, archiving drops them.
-- Backward compatible: the snapshot only gains a "scripts" key when the
-- connector HAS scripts, so every existing hash stays byte-identical and no
-- spurious versions appear after this migration.
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE connector_scripts
  ADD CONSTRAINT connector_scripts_position_unique
  UNIQUE (connector_id, position) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION connector_config_snapshot(p_connector_id uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'name',          c.name,
    'description',   c.description,
    'connectorType', c.connector_type,
    'endpoint',      c.endpoint,
    'parameters',    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id',       p.id,
               'key',      p.key,
               'type',     p.type,
               'required', p.required,
               'value',    p.value,
               'hasValue', CASE WHEN p.type = 'secret'
                                THEN p.secret_ciphertext IS NOT NULL
                                ELSE btrim(p.value) <> '' END
             ) ORDER BY p.position)
      FROM connector_parameters p
      WHERE p.connector_id = c.id), '[]'::jsonb)
  )
  || COALESCE((
      SELECT jsonb_build_object('scripts', jsonb_agg(jsonb_build_object(
               'id',       s.id,
               'filename', s.filename,
               'language', s.language,
               'content',  s.content
             ) ORDER BY s.position))
      FROM connector_scripts s
      WHERE s.connector_id = c.id
      HAVING count(*) > 0), '{}'::jsonb)
  FROM connectors c
  WHERE c.id = p_connector_id
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION connector_capture_version(p_connector_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  c          connectors%ROWTYPE;
  prev       connector_versions%ROWTYPE;
  has_prev   boolean;
  snap       jsonb;
  snap_hash  text;
  actor      integer;
  kind       version_change_kind;
  restored   integer;
  next_ver   integer;
  changed    text[] := '{}';
BEGIN
  -- NO KEY UPDATE: serializes editors without conflicting with FK KEY SHARE locks.
  SELECT * INTO c FROM connectors WHERE id = p_connector_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  snap := connector_config_snapshot(p_connector_id);
  snap_hash := connector_config_hash(snap);

  SELECT * INTO prev FROM connector_versions
   WHERE connector_id = p_connector_id
   ORDER BY version DESC LIMIT 1;
  has_prev := FOUND;

  IF has_prev AND prev.config_hash = snap_hash THEN
    RETURN;
  END IF;

  actor := NULLIF(current_setting('app.user_id', true), '')::integer;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'connector % changed without an actor', p_connector_id
      USING ERRCODE = 'AB001',
            HINT = 'Run writes inside withActor() / SELECT set_config(''app.user_id'', <id>, true).';
  END IF;

  IF split_part(current_setting('app.restore_from', true), ':', 1) = p_connector_id::text THEN
    restored := split_part(current_setting('app.restore_from', true), ':', 2)::integer;
  END IF;

  kind := CASE
    WHEN restored IS NOT NULL THEN 'restore'
    WHEN NOT has_prev AND current_setting('app.change_kind', true) = 'import' THEN 'import'
    WHEN NOT has_prev THEN 'create'
    ELSE 'update'
  END;

  IF has_prev THEN
    changed := array_remove(ARRAY[
      CASE WHEN prev.name           IS DISTINCT FROM c.name           THEN 'name' END,
      CASE WHEN prev.description    IS DISTINCT FROM c.description    THEN 'description' END,
      CASE WHEN prev.connector_type IS DISTINCT FROM c.connector_type THEN 'connectorType' END,
      CASE WHEN prev.endpoint       IS DISTINCT FROM c.endpoint       THEN 'endpoint' END,
      CASE WHEN prev.parameters     IS DISTINCT FROM snap->'parameters' THEN 'parameters' END,
      CASE WHEN COALESCE(prev.scripts, '[]'::jsonb) IS DISTINCT FROM COALESCE(snap->'scripts', '[]'::jsonb)
           THEN 'scripts' END
    ], NULL);
  END IF;

  next_ver := COALESCE(prev.version, 0) + 1;

  INSERT INTO connector_versions (
    connector_id, version, parent_version, change_kind, restored_from_version,
    name, description, connector_type, endpoint, parameters, scripts,
    config_hash, changed_fields, change_note, created_by
  ) VALUES (
    p_connector_id, next_ver, prev.version, kind, restored,
    c.name, c.description, c.connector_type, c.endpoint, snap->'parameters', snap->'scripts',
    snap_hash, changed, NULLIF(current_setting('app.change_note', true), ''), actor
  );

  UPDATE connectors
     SET current_version = next_ver, updated_at = now(), updated_by = actor
   WHERE id = p_connector_id;
END;
$$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER connector_scripts_capture_version
  AFTER INSERT OR UPDATE OR DELETE ON connector_scripts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION connector_version_trigger();
--> statement-breakpoint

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
  SELECT (e->>'id')::uuid, p_connector_id, (t.ord - 1)::integer, e->>'key',
         (e->>'type')::parameter_type, (e->>'required')::boolean,
         CASE WHEN e->>'type' = 'secret' THEN NULL ELSE COALESCE(e->>'value', '') END,
         CASE WHEN e->>'type' = 'secret'
              THEN COALESCE(secrets_by_id->>(e->>'id'), secrets_by_key->>(e->>'key')) END
    FROM jsonb_array_elements(v.parameters) WITH ORDINALITY AS t(e, ord);

  DELETE FROM connector_scripts WHERE connector_id = p_connector_id;
  INSERT INTO connector_scripts (id, connector_id, position, filename, language, content)
  SELECT (e->>'id')::uuid, p_connector_id, (t.ord - 1)::integer, e->>'filename',
         (e->>'language')::script_language, e->>'content'
    FROM jsonb_array_elements(COALESCE(v.scripts, '[]'::jsonb)) WITH ORDINALITY AS t(e, ord);
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION archive_connector_versions(p_retention interval) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  actor    integer := NULLIF(current_setting('app.user_id', true), '')::integer;
  archived integer;
BEGIN
  IF p_retention IS NULL OR p_retention <= interval '0' OR p_retention > interval '14 days' THEN
    RAISE EXCEPTION 'retention must be greater than 0 and at most 14 days, got %', p_retention
      USING ERRCODE = '22023';
  END IF;

  IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE id = actor AND is_system) THEN
    RAISE EXCEPTION 'version retention can only be run by a system user'
      USING ERRCODE = 'AB006',
            HINT = 'Run it via withSystemActor() (acts as system_default).';
  END IF;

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
         endpoint = NULL, parameters = NULL, scripts = NULL
    FROM connectors c
   WHERE v.connector_id = c.id
     AND v.archived_at IS NULL
     AND v.created_at < now() - p_retention
     AND v.version < c.current_version;
  GET DIAGNOSTICS archived = ROW_COUNT;

  PERFORM set_config('app.allow_version_archive', 'off', true);
  RETURN archived;
END;
$$;
--> statement-breakpoint

-- Listing view gains script_count (new columns must go last in CREATE OR REPLACE VIEW).
CREATE OR REPLACE VIEW connector_overview AS
SELECT
  c.id, c.name, c.description, c.connector_type, c.endpoint, c.current_version,
  c.created_by, c.updated_by, c.created_at, c.updated_at,
  p.parameter_count,
  (c.endpoint ~* '^[a-z][a-z0-9+.-]*://[^[:space:]/]+') AS has_valid_endpoint,
  p.missing_required_count,
  p.blank_key_count,
  d.duplicate_key_count,
  CASE WHEN c.endpoint ~* '^[a-z][a-z0-9+.-]*://[^[:space:]/]+'
        AND p.missing_required_count = 0
        AND p.blank_key_count = 0
        AND d.duplicate_key_count = 0
       THEN 'ready' ELSE 'draft' END AS status,
  (SELECT count(*)::integer FROM connector_scripts s WHERE s.connector_id = c.id) AS script_count
FROM connectors c
CROSS JOIN LATERAL (
  SELECT count(*)::integer AS parameter_count,
         (count(*) FILTER (WHERE cp.required AND CASE WHEN cp.type = 'secret'
                                                     THEN cp.secret_ciphertext IS NULL
                                                     ELSE btrim(cp.value) = '' END))::integer
           AS missing_required_count,
         (count(*) FILTER (WHERE connector_env_var_name(cp.key) = ''))::integer AS blank_key_count
    FROM connector_parameters cp
   WHERE cp.connector_id = c.id
) p
CROSS JOIN LATERAL (
  SELECT count(*)::integer AS duplicate_key_count
    FROM (SELECT connector_env_var_name(cp.key) AS env
            FROM connector_parameters cp
           WHERE cp.connector_id = c.id AND connector_env_var_name(cp.key) <> ''
           GROUP BY 1 HAVING count(*) > 1) dup
) d
WHERE c.deleted_at IS NULL;
