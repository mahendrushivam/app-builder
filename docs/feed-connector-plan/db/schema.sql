-- ════════════════════════════════════════════════════════════════════
-- GENERATED REFERENCE: do not run or edit.
-- pg_dump --schema-only of a fresh database after `npm run db:migrate`
-- (migrations 0000 → 0008). Source of truth: server/src/db/schema.ts +
-- server/drizzle/*.sql. Regenerate after any schema change.
-- ════════════════════════════════════════════════════════════════════

-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';

-- Name: connector_type; Type: TYPE; Schema: public; Owner: -

CREATE TYPE public.connector_type AS ENUM (
    'rest_api',
    'rss_atom',
    'webhook',
    'csv_file',
    'custom'
);

-- Name: download_format; Type: TYPE; Schema: public; Owner: -

CREATE TYPE public.download_format AS ENUM (
    'zip',
    'json'
);

-- Name: parameter_type; Type: TYPE; Schema: public; Owner: -

CREATE TYPE public.parameter_type AS ENUM (
    'string',
    'number',
    'boolean',
    'secret'
);

-- Name: script_language; Type: TYPE; Schema: public; Owner: -

CREATE TYPE public.script_language AS ENUM (
    'python',
    'javascript'
);

-- Name: version_change_kind; Type: TYPE; Schema: public; Owner: -

CREATE TYPE public.version_change_kind AS ENUM (
    'create',
    'update',
    'restore',
    'import'
);

-- Name: archive_connector_versions(interval); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.archive_connector_versions(p_retention interval) RETURNS integer
    LANGUAGE plpgsql
    AS $$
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

-- Name: connector_capture_version(uuid); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.connector_capture_version(p_connector_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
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

-- Name: connector_config_hash(jsonb); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.connector_config_hash(p_snapshot jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  -- jsonb's text form is canonical (sorted keys, normalized whitespace).
  SELECT encode(sha256(convert_to(p_snapshot::text, 'UTF8')), 'hex')
$$;

-- Name: connector_config_snapshot(uuid); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.connector_config_snapshot(p_connector_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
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

-- Name: connector_env_var_name(text); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.connector_env_var_name(p_key text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT upper(trim(both '_' from regexp_replace(btrim(p_key), '[^A-Za-z0-9]+', '_', 'g')))
$$;

-- Name: connector_version_trigger(); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.connector_version_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

-- Name: forbid_history_mutation(); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.forbid_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

-- Name: purge_connector(uuid); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.purge_connector(p_connector_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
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

-- Name: reject_download_of_archived_version(); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.reject_download_of_archived_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

-- Name: restore_connector_version(uuid, integer); Type: FUNCTION; Schema: public; Owner: -

CREATE FUNCTION public.restore_connector_version(p_connector_id uuid, p_version integer) RETURNS void
    LANGUAGE plpgsql
    AS $$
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

-- Name: activity_events; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.activity_events (
    id bigint NOT NULL,
    connector_id uuid NOT NULL,
    user_id integer NOT NULL,
    action text NOT NULL,
    version integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Name: activity_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -

ALTER TABLE public.activity_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.activity_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Name: connector_downloads; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.connector_downloads (
    id bigint NOT NULL,
    connector_id uuid NOT NULL,
    version integer NOT NULL,
    user_id integer NOT NULL,
    format public.download_format NOT NULL,
    size_bytes integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT connector_downloads_size_non_negative CHECK ((size_bytes >= 0))
);

-- Name: connector_downloads_id_seq; Type: SEQUENCE; Schema: public; Owner: -

ALTER TABLE public.connector_downloads ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.connector_downloads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Name: connector_parameters; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.connector_parameters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    connector_id uuid NOT NULL,
    "position" integer NOT NULL,
    key character varying(128) DEFAULT ''::character varying NOT NULL,
    type public.parameter_type DEFAULT 'string'::public.parameter_type NOT NULL,
    required boolean DEFAULT false NOT NULL,
    value text,
    secret_ciphertext text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT connector_parameters_position_non_negative CHECK (("position" >= 0)),
    CONSTRAINT connector_parameters_secret_storage CHECK (
CASE
    WHEN (type = 'secret'::public.parameter_type) THEN (value IS NULL)
    ELSE ((value IS NOT NULL) AND (secret_ciphertext IS NULL))
END)
);

-- Name: connector_scripts; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.connector_scripts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    connector_id uuid NOT NULL,
    "position" integer NOT NULL,
    filename character varying(100) NOT NULL,
    language public.script_language NOT NULL,
    content text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT connector_scripts_content_size CHECK ((octet_length(content) <= 65536)),
    CONSTRAINT connector_scripts_filename_safe CHECK (((filename)::text ~ '^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(py|js|mjs)$'::text)),
    CONSTRAINT connector_scripts_language_matches_extension CHECK (((language = 'python'::public.script_language) = ((filename)::text ~ '\.py$'::text))),
    CONSTRAINT connector_scripts_position_non_negative CHECK (("position" >= 0))
);

-- Name: connectors; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.connectors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(120) NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    connector_type public.connector_type NOT NULL,
    endpoint text DEFAULT ''::text NOT NULL,
    current_version integer DEFAULT 0 NOT NULL,
    created_by integer NOT NULL,
    updated_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by integer,
    import_key character varying(64),
    CONSTRAINT connectors_current_version_non_negative CHECK ((current_version >= 0)),
    CONSTRAINT connectors_deleted_consistency CHECK (((deleted_at IS NULL) = (deleted_by IS NULL))),
    CONSTRAINT connectors_name_not_blank CHECK ((btrim((name)::text) <> ''::text))
);

-- Name: connector_overview; Type: VIEW; Schema: public; Owner: -

CREATE VIEW public.connector_overview AS
 SELECT c.id,
    c.name,
    c.description,
    c.connector_type,
    c.endpoint,
    c.current_version,
    c.created_by,
    c.updated_by,
    c.created_at,
    c.updated_at,
    p.parameter_count,
    (c.endpoint ~* '^[a-z][a-z0-9+.-]*://[^[:space:]/]+'::text) AS has_valid_endpoint,
    p.missing_required_count,
    p.blank_key_count,
    d.duplicate_key_count,
        CASE
            WHEN ((c.endpoint ~* '^[a-z][a-z0-9+.-]*://[^[:space:]/]+'::text) AND (p.missing_required_count = 0) AND (p.blank_key_count = 0) AND (d.duplicate_key_count = 0)) THEN 'ready'::text
            ELSE 'draft'::text
        END AS status,
    ( SELECT (count(*))::integer AS count
           FROM public.connector_scripts s
          WHERE (s.connector_id = c.id)) AS script_count
   FROM ((public.connectors c
     CROSS JOIN LATERAL ( SELECT (count(*))::integer AS parameter_count,
            (count(*) FILTER (WHERE (cp.required AND
                CASE
                    WHEN (cp.type = 'secret'::public.parameter_type) THEN (cp.secret_ciphertext IS NULL)
                    ELSE (btrim(cp.value) = ''::text)
                END)))::integer AS missing_required_count,
            (count(*) FILTER (WHERE (public.connector_env_var_name((cp.key)::text) = ''::text)))::integer AS blank_key_count
           FROM public.connector_parameters cp
          WHERE (cp.connector_id = c.id)) p)
     CROSS JOIN LATERAL ( SELECT (count(*))::integer AS duplicate_key_count
           FROM ( SELECT public.connector_env_var_name((cp.key)::text) AS env
                   FROM public.connector_parameters cp
                  WHERE ((cp.connector_id = c.id) AND (public.connector_env_var_name((cp.key)::text) <> ''::text))
                  GROUP BY (public.connector_env_var_name((cp.key)::text))
                 HAVING (count(*) > 1)) dup) d)
  WHERE (c.deleted_at IS NULL);

-- Name: connector_versions; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.connector_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    connector_id uuid NOT NULL,
    version integer NOT NULL,
    parent_version integer,
    change_kind public.version_change_kind NOT NULL,
    restored_from_version integer,
    name character varying(120),
    description text,
    connector_type public.connector_type,
    endpoint text,
    parameters jsonb,
    config_hash character varying(64) NOT NULL,
    changed_fields text[] DEFAULT '{}'::text[] NOT NULL,
    change_note text,
    created_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    archived_by integer,
    download_count integer,
    scripts jsonb,
    CONSTRAINT connector_versions_archive_metadata CHECK ((((archived_at IS NULL) = (archived_by IS NULL)) AND ((archived_at IS NULL) = (download_count IS NULL)) AND ((download_count IS NULL) OR (download_count >= 0)))),
    CONSTRAINT connector_versions_content_iff_active CHECK (((archived_at IS NULL) = ((name IS NOT NULL) AND (description IS NOT NULL) AND (connector_type IS NOT NULL) AND (endpoint IS NOT NULL) AND (parameters IS NOT NULL)))),
    CONSTRAINT connector_versions_parameters_is_array CHECK (((parameters IS NULL) OR (jsonb_typeof(parameters) = 'array'::text))),
    CONSTRAINT connector_versions_parent_is_previous CHECK ((((version = 1) AND (parent_version IS NULL)) OR (parent_version = (version - 1)))),
    CONSTRAINT connector_versions_restore_consistency CHECK ((((change_kind = 'restore'::public.version_change_kind) = (restored_from_version IS NOT NULL)) AND ((restored_from_version IS NULL) OR (restored_from_version < version)))),
    CONSTRAINT connector_versions_version_positive CHECK ((version >= 1))
);

-- Name: users; Type: TABLE; Schema: public; Owner: -

CREATE TABLE public.users (
    id integer NOT NULL,
    username character varying(64) NOT NULL,
    password_hash character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    is_system boolean DEFAULT false NOT NULL
);

-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

-- Name: users id; Type: DEFAULT; Schema: public; Owner: -

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

-- Name: activity_events activity_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.activity_events
    ADD CONSTRAINT activity_events_pkey PRIMARY KEY (id);

-- Name: connector_downloads connector_downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_downloads
    ADD CONSTRAINT connector_downloads_pkey PRIMARY KEY (id);

-- Name: connector_parameters connector_parameters_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_parameters
    ADD CONSTRAINT connector_parameters_pkey PRIMARY KEY (id);

-- Name: connector_parameters connector_parameters_position_unique; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_parameters
    ADD CONSTRAINT connector_parameters_position_unique UNIQUE (connector_id, "position") DEFERRABLE INITIALLY DEFERRED;

-- Name: connector_scripts connector_scripts_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_scripts
    ADD CONSTRAINT connector_scripts_pkey PRIMARY KEY (id);

-- Name: connector_scripts connector_scripts_position_unique; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_scripts
    ADD CONSTRAINT connector_scripts_position_unique UNIQUE (connector_id, "position") DEFERRABLE INITIALLY DEFERRED;

-- Name: connector_versions connector_versions_connector_version_unique; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_versions
    ADD CONSTRAINT connector_versions_connector_version_unique UNIQUE (connector_id, version);

-- Name: connector_versions connector_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_versions
    ADD CONSTRAINT connector_versions_pkey PRIMARY KEY (id);

-- Name: connectors connectors_import_key_unique; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_import_key_unique UNIQUE (import_key);

-- Name: connectors connectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_pkey PRIMARY KEY (id);

-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

-- Name: users users_username_unique; Type: CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_unique UNIQUE (username);

-- Name: activity_events_connector_created_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX activity_events_connector_created_idx ON public.activity_events USING btree (connector_id, created_at DESC NULLS LAST);

-- Name: connector_downloads_connector_created_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connector_downloads_connector_created_idx ON public.connector_downloads USING btree (connector_id, created_at);

-- Name: connector_downloads_created_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connector_downloads_created_idx ON public.connector_downloads USING btree (created_at);

-- Name: connector_scripts_filename_unique; Type: INDEX; Schema: public; Owner: -

CREATE UNIQUE INDEX connector_scripts_filename_unique ON public.connector_scripts USING btree (connector_id, lower((filename)::text));

-- Name: connector_versions_created_at_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connector_versions_created_at_idx ON public.connector_versions USING btree (connector_id, created_at DESC NULLS LAST);

-- Name: connector_versions_retention_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connector_versions_retention_idx ON public.connector_versions USING btree (created_at) WHERE (archived_at IS NULL);

-- Name: connectors_live_search_trgm_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connectors_live_search_trgm_idx ON public.connectors USING gin (((((((name)::text || ' '::text) || description) || ' '::text) || endpoint)) public.gin_trgm_ops) WHERE (deleted_at IS NULL);

-- Name: connectors_live_type_updated_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connectors_live_type_updated_idx ON public.connectors USING btree (connector_type, updated_at DESC NULLS LAST) WHERE (deleted_at IS NULL);

-- Name: connectors_live_updated_idx; Type: INDEX; Schema: public; Owner: -

CREATE INDEX connectors_live_updated_idx ON public.connectors USING btree (updated_at DESC NULLS LAST) WHERE (deleted_at IS NULL);

-- Name: activity_events activity_events_append_only; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER activity_events_append_only BEFORE DELETE OR UPDATE ON public.activity_events FOR EACH ROW EXECUTE FUNCTION public.forbid_history_mutation();

-- Name: activity_events activity_events_no_truncate; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER activity_events_no_truncate BEFORE TRUNCATE ON public.activity_events FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_history_mutation();

-- Name: connector_downloads connector_downloads_append_only; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER connector_downloads_append_only BEFORE DELETE OR UPDATE ON public.connector_downloads FOR EACH ROW EXECUTE FUNCTION public.forbid_history_mutation();

-- Name: connector_downloads connector_downloads_no_truncate; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER connector_downloads_no_truncate BEFORE TRUNCATE ON public.connector_downloads FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_history_mutation();

-- Name: connector_downloads connector_downloads_reject_archived; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER connector_downloads_reject_archived BEFORE INSERT ON public.connector_downloads FOR EACH ROW EXECUTE FUNCTION public.reject_download_of_archived_version();

-- Name: connector_parameters connector_parameters_capture_version; Type: TRIGGER; Schema: public; Owner: -

CREATE CONSTRAINT TRIGGER connector_parameters_capture_version AFTER INSERT OR DELETE OR UPDATE ON public.connector_parameters DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.connector_version_trigger();

-- Name: connector_scripts connector_scripts_capture_version; Type: TRIGGER; Schema: public; Owner: -

CREATE CONSTRAINT TRIGGER connector_scripts_capture_version AFTER INSERT OR DELETE OR UPDATE ON public.connector_scripts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.connector_version_trigger();

-- Name: connector_versions connector_versions_append_only; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER connector_versions_append_only BEFORE DELETE OR UPDATE ON public.connector_versions FOR EACH ROW EXECUTE FUNCTION public.forbid_history_mutation();

-- Name: connector_versions connector_versions_no_truncate; Type: TRIGGER; Schema: public; Owner: -

CREATE TRIGGER connector_versions_no_truncate BEFORE TRUNCATE ON public.connector_versions FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_history_mutation();

-- Name: connectors connectors_capture_version; Type: TRIGGER; Schema: public; Owner: -

CREATE CONSTRAINT TRIGGER connectors_capture_version AFTER INSERT OR UPDATE OF name, description, connector_type, endpoint ON public.connectors DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.connector_version_trigger();

-- Name: activity_events activity_events_connector_id_connectors_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.activity_events
    ADD CONSTRAINT activity_events_connector_id_connectors_id_fk FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE RESTRICT;

-- Name: activity_events activity_events_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.activity_events
    ADD CONSTRAINT activity_events_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

-- Name: activity_events activity_events_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.activity_events
    ADD CONSTRAINT activity_events_version_fk FOREIGN KEY (connector_id, version) REFERENCES public.connector_versions(connector_id, version) ON DELETE RESTRICT;

-- Name: connector_downloads connector_downloads_connector_id_connectors_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_downloads
    ADD CONSTRAINT connector_downloads_connector_id_connectors_id_fk FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE RESTRICT;

-- Name: connector_downloads connector_downloads_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_downloads
    ADD CONSTRAINT connector_downloads_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

-- Name: connector_downloads connector_downloads_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_downloads
    ADD CONSTRAINT connector_downloads_version_fk FOREIGN KEY (connector_id, version) REFERENCES public.connector_versions(connector_id, version) ON DELETE RESTRICT;

-- Name: connector_parameters connector_parameters_connector_id_connectors_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_parameters
    ADD CONSTRAINT connector_parameters_connector_id_connectors_id_fk FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE CASCADE;

-- Name: connector_scripts connector_scripts_connector_id_connectors_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_scripts
    ADD CONSTRAINT connector_scripts_connector_id_connectors_id_fk FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE CASCADE;

-- Name: connector_versions connector_versions_archived_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_versions
    ADD CONSTRAINT connector_versions_archived_by_users_id_fk FOREIGN KEY (archived_by) REFERENCES public.users(id) ON DELETE RESTRICT;

-- Name: connector_versions connector_versions_connector_id_connectors_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_versions
    ADD CONSTRAINT connector_versions_connector_id_connectors_id_fk FOREIGN KEY (connector_id) REFERENCES public.connectors(id) ON DELETE RESTRICT;

-- Name: connector_versions connector_versions_created_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connector_versions
    ADD CONSTRAINT connector_versions_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;

-- Name: connectors connectors_created_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;

-- Name: connectors connectors_deleted_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_deleted_by_users_id_fk FOREIGN KEY (deleted_by) REFERENCES public.users(id) ON DELETE RESTRICT;

-- Name: connectors connectors_updated_by_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -

ALTER TABLE ONLY public.connectors
    ADD CONSTRAINT connectors_updated_by_users_id_fk FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE RESTRICT;

