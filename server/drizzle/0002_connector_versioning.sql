-- ════════════════════════════════════════════════════════════════════════════
-- 0002 · Connector versioning (hand-written; drizzle-kit can't express this)
--
-- Design (see docs/feed-connector-plan/DB_SCHEMA.md):
--   • `connectors` + `connector_parameters` are the mutable working copy.
--   • `connector_versions` is an immutable, append-only history of snapshots.
--   • Versions are captured BY THE DATABASE via DEFERRED constraint triggers,
--     so every write path (API, scripts, psql) is versioned, and one
--     transaction produces at most ONE version per connector no matter how
--     many rows it touched.
--   • A version is only written when the config hash changes (no-op saves and
--     secret rotations don't create versions).
--   • Every version has an author: the transaction must set app.user_id.
--
-- Transaction-local settings read by the triggers (set with set_config(…, true)):
--   app.user_id        (required) users.id of the actor
--   app.change_note    (optional) free-text note stored on the version
--   app.change_kind    (optional) 'import' ⇒ first version is kind 'import'
--   app.restore_from   (internal) set by restore_connector_version()
--   app.allow_history_purge (internal) set by purge_connector()
--
-- Custom SQLSTATEs raised here (mapped to API errors in the app layer):
--   AB001 actor missing · AB002 history is append-only
--   AB003 version not found · AB004 connector is deleted
-- ════════════════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint

-- Parameter order must be unique per connector, but DEFERRABLE so a reorder
-- (swapping positions with plain UPDATEs) is valid inside a transaction.
ALTER TABLE connector_parameters
  ADD CONSTRAINT connector_parameters_position_unique
  UNIQUE (connector_id, position) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint

-- Listing search: ILIKE '%term%' over name + description + endpoint.
CREATE INDEX connectors_live_search_trgm_idx ON connectors
  USING gin ((name || ' ' || description || ' ' || endpoint) gin_trgm_ops)
  WHERE deleted_at IS NULL;
--> statement-breakpoint

-- ── Helpers ─────────────────────────────────────────────────────────────────

-- Environment-variable name a parameter key maps to in .env.example
-- (same rule the ZIP builder uses): upper-case, non-alphanumerics → '_'.
CREATE FUNCTION connector_env_var_name(p_key text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT upper(trim(both '_' from regexp_replace(btrim(p_key), '[^A-Za-z0-9]+', '_', 'g')))
$$;
--> statement-breakpoint

-- Canonical config snapshot of the working copy. Secret VALUES are never
-- included (only whether one is set), so history never holds secrets and
-- rotating a secret doesn't change the hash.
CREATE FUNCTION connector_config_snapshot(p_connector_id uuid) RETURNS jsonb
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
               'value',    p.value,            -- NULL for secrets (CHECK-enforced)
               'hasValue', CASE WHEN p.type = 'secret'
                                THEN p.secret_ciphertext IS NOT NULL
                                ELSE btrim(p.value) <> '' END
             ) ORDER BY p.position)
      FROM connector_parameters p
      WHERE p.connector_id = c.id), '[]'::jsonb)
  )
  FROM connectors c
  WHERE c.id = p_connector_id
$$;
--> statement-breakpoint

CREATE FUNCTION connector_config_hash(p_snapshot jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  -- jsonb's text form is canonical (sorted keys, normalized whitespace).
  SELECT encode(sha256(convert_to(p_snapshot::text, 'UTF8')), 'hex')
$$;
--> statement-breakpoint

-- ── Version capture ─────────────────────────────────────────────────────────

CREATE FUNCTION connector_capture_version(p_connector_id uuid) RETURNS void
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
  -- Lock the head row: serializes concurrent editors of the same connector so
  -- version numbers stay gap-free and each snapshot sees committed data.
  -- NO KEY UPDATE (not FOR UPDATE): it must not conflict with the KEY SHARE
  -- locks that FK checks take when another transaction inserts parameters,
  -- otherwise two concurrent editors deadlock at commit.
  SELECT * INTO c FROM connectors WHERE id = p_connector_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN; -- connector purged in this same transaction
  END IF;

  snap := connector_config_snapshot(p_connector_id);
  snap_hash := connector_config_hash(snap);

  SELECT * INTO prev FROM connector_versions
   WHERE connector_id = p_connector_id
   ORDER BY version DESC LIMIT 1;
  has_prev := FOUND;

  IF has_prev AND prev.config_hash = snap_hash THEN
    RETURN; -- nothing changed (no-op save, secret rotation, or already captured)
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
      CASE WHEN prev.parameters     IS DISTINCT FROM snap->'parameters' THEN 'parameters' END
    ], NULL);
  END IF;

  next_ver := COALESCE(prev.version, 0) + 1;

  INSERT INTO connector_versions (
    connector_id, version, parent_version, change_kind, restored_from_version,
    name, description, connector_type, endpoint, parameters,
    config_hash, changed_fields, change_note, created_by
  ) VALUES (
    p_connector_id, next_ver, prev.version, kind, restored,
    c.name, c.description, c.connector_type, c.endpoint, snap->'parameters',
    snap_hash, changed, NULLIF(current_setting('app.change_note', true), ''), actor
  );

  -- Head pointer + "last edited" metadata follow the newest version. This
  -- UPDATE doesn't touch versioned columns, so it doesn't re-fire the trigger.
  UPDATE connectors
     SET current_version = next_ver, updated_at = now(), updated_by = actor
   WHERE id = p_connector_id;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION connector_version_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'connectors' THEN
    PERFORM connector_capture_version(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM connector_capture_version(OLD.connector_id);
  ELSE
    PERFORM connector_capture_version(NEW.connector_id);
    IF TG_OP = 'UPDATE' AND OLD.connector_id <> NEW.connector_id THEN
      PERFORM connector_capture_version(OLD.connector_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

-- DEFERRABLE INITIALLY DEFERRED ⇒ fires at COMMIT, after all of the
-- transaction's statements, so it snapshots the final state exactly once.
-- Only versioned columns are listed, so soft-delete and the trigger's own
-- head-pointer UPDATE don't fire it.
CREATE CONSTRAINT TRIGGER connectors_capture_version
  AFTER INSERT OR UPDATE OF name, description, connector_type, endpoint ON connectors
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION connector_version_trigger();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER connector_parameters_capture_version
  AFTER INSERT OR UPDATE OR DELETE ON connector_parameters
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION connector_version_trigger();
--> statement-breakpoint

-- ── History is append-only ──────────────────────────────────────────────────

CREATE FUNCTION forbid_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE')
     AND current_setting('app.allow_history_purge', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NULL END;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'AB002',
          HINT = 'History can only be removed through purge_connector().';
END;
$$;
--> statement-breakpoint

CREATE TRIGGER connector_versions_append_only
  BEFORE UPDATE OR DELETE ON connector_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER connector_versions_no_truncate
  BEFORE TRUNCATE ON connector_versions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER connector_downloads_append_only
  BEFORE UPDATE OR DELETE ON connector_downloads
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER connector_downloads_no_truncate
  BEFORE TRUNCATE ON connector_downloads
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER activity_events_append_only
  BEFORE UPDATE OR DELETE ON activity_events
  FOR EACH ROW EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint
CREATE TRIGGER activity_events_no_truncate
  BEFORE TRUNCATE ON activity_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_history_mutation();
--> statement-breakpoint

-- ── Restore (git-revert style: creates a NEW version with old content) ─────

CREATE FUNCTION restore_connector_version(p_connector_id uuid, p_version integer)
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

  PERFORM set_config('app.restore_from', p_connector_id::text || ':' || p_version, true);

  -- Secrets aren't versioned: keep today's values, matched by parameter id,
  -- falling back to the key.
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
  -- The deferred triggers capture the resulting state as a new 'restore' version.
END;
$$;
--> statement-breakpoint

-- ── Purge (the only way to remove history; admin/GDPR use) ─────────────────

CREATE FUNCTION purge_connector(p_connector_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('app.allow_history_purge', 'on', true);
  DELETE FROM activity_events     WHERE connector_id = p_connector_id;
  DELETE FROM connector_downloads WHERE connector_id = p_connector_id;
  DELETE FROM connector_versions  WHERE connector_id = p_connector_id;
  DELETE FROM connectors          WHERE id = p_connector_id; -- parameters cascade
  PERFORM set_config('app.allow_history_purge', 'off', true);
END;
$$;
--> statement-breakpoint

-- ── Listing view: live connectors + the single Ready/Draft rule ────────────

CREATE VIEW connector_overview AS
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
       THEN 'ready' ELSE 'draft' END AS status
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
