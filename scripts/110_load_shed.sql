-- Migration 110: automatic load shedding.
--
-- When Postgres is under pressure (connections nearly used up, many queries at once), background
-- work backs off so sign-in, the job feed and payments keep getting connections, then resumes by
-- itself once the database has been calm for a few minutes.
--
--   load_shed_probe()      reads connection pressure and moves normal <-> busy <-> critical, with hysteresis
--   load_shed_level()      the level in force (respects the manual override)
--   load_shed_allows(g)    may background group g run right now?  (used by pg_cron and the dashboard)
--   load_shed_capacity(n)  how many applications may start now (halved when busy, 1 when critical)
--   load_shed_status()     everything the Settings card shows
--   load_shed_gate_cron()  wraps scheduled jobs so they check allows(); reversible
--
-- Settings live in site_switches row key = 'load_shed' (enabled + value jsonb), so saving other
-- dashboard settings can never overwrite them. All objects are new; no existing table is changed.

CREATE TABLE IF NOT EXISTS public.load_shed_state (
  id          int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  level       text NOT NULL DEFAULT 'normal',
  since       timestamptz NOT NULL DEFAULT now(),
  below_since timestamptz,
  conns       int, max_conns int, active int, waiting int, longest_s int,
  ratio       numeric,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  reason      text
);
INSERT INTO public.load_shed_state (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.load_shed_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  kind       text NOT NULL,       -- 'level' (changed) | 'skip' (a job was held back)
  level      text,
  group_name text,
  detail     text
);
CREATE INDEX IF NOT EXISTS idx_load_shed_log_at ON public.load_shed_log (at DESC);

CREATE TABLE IF NOT EXISTS public.load_shed_cron_backup (jobname text PRIMARY KEY, command text NOT NULL);

ALTER TABLE public.load_shed_state       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.load_shed_log         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.load_shed_cron_backup ENABLE ROW LEVEL SECURITY;

-- ── settings, with defaults ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.load_shed_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled', true, 'mode', 'auto', 'busyAt', 75, 'criticalAt', 90,
                            'resumeBelow', 65, 'resumeAfterMin', 3, 'groups', '{}'::jsonb)
         || coalesce((SELECT value FROM site_switches WHERE key = 'load_shed'), '{}'::jsonb)
         || jsonb_build_object('enabled', coalesce((SELECT enabled FROM site_switches WHERE key = 'load_shed'), true));
$$;

-- ── probe: measure, then move the level (escalate at once, relax only after a calm spell) ─────
CREATE OR REPLACE FUNCTION public.load_shed_probe(p_conns int DEFAULT NULL, p_max int DEFAULT NULL, p_active int DEFAULT NULL)
RETURNS public.load_shed_state
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cfg jsonb := load_shed_config();
  st  load_shed_state%ROWTYPE;
  v_conns int; v_max int; v_active int; v_waiting int; v_longest int; v_ratio numeric;
  raw text; nxt text; prior text; calm boolean; v_below timestamptz; v_reason text;
  rank_of constant jsonb := '{"normal":0,"busy":1,"critical":2}';
BEGIN
  SELECT * INTO st FROM load_shed_state WHERE id = 1;
  prior := st.level;
  IF p_conns IS NULL AND st.checked_at > now() - interval '5 seconds' THEN RETURN st; END IF;  -- shared by every caller

  SELECT count(*), count(*) FILTER (WHERE state = 'active'), count(*) FILTER (WHERE wait_event_type = 'Lock'),
         coalesce(max(extract(epoch FROM now() - query_start)) FILTER (WHERE state = 'active'), 0)::int
    INTO v_conns, v_active, v_waiting, v_longest
    FROM pg_stat_activity
   WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()
     AND coalesce(application_name, '') NOT ILIKE 'realtime%' AND coalesce(query, '') NOT ILIKE 'START_REPLICATION%';
  v_max := coalesce(p_max, current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int);
  v_conns := coalesce(p_conns, v_conns);
  v_active := coalesce(p_active, v_active);
  v_ratio := round(100.0 * v_conns / greatest(v_max, 1), 1);

  raw := CASE WHEN v_ratio >= (cfg->>'criticalAt')::numeric THEN 'critical'
              WHEN v_ratio >= (cfg->>'busyAt')::numeric OR v_active >= 10 THEN 'busy'
              ELSE 'normal' END;
  v_reason := format('%s of %s connections in use (%s%%), %s queries running, longest %ss', v_conns, v_max, v_ratio, v_active, v_longest);
  calm := v_ratio < (cfg->>'resumeBelow')::numeric AND v_active < 5;

  nxt := st.level; v_below := st.below_since;
  IF (rank_of->>raw)::int > (rank_of->>st.level)::int THEN
    nxt := raw; v_below := NULL;                                   -- worse: act immediately
  ELSIF (rank_of->>raw)::int = (rank_of->>st.level)::int THEN
    v_below := NULL;
  ELSIF calm THEN                                                   -- better and quiet: start/continue the calm timer
    v_below := coalesce(st.below_since, now());
    IF now() - v_below >= make_interval(mins => (cfg->>'resumeAfterMin')::int) THEN nxt := raw; v_below := NULL; END IF;
  ELSE
    v_below := NULL;                                                -- better but not quiet enough: hold
  END IF;

  UPDATE load_shed_state
     SET level = nxt, since = CASE WHEN nxt <> st.level THEN now() ELSE since END, below_since = v_below,
         conns = v_conns, max_conns = v_max, active = v_active, waiting = v_waiting, longest_s = v_longest,
         ratio = v_ratio, checked_at = now(), reason = v_reason
   WHERE id = 1 RETURNING * INTO st;
  IF nxt <> prior THEN
    INSERT INTO load_shed_log (kind, level, detail) VALUES ('level', nxt, format('%s -> %s: %s', prior, nxt, v_reason));
    DELETE FROM load_shed_log WHERE at < now() - interval '7 days';
  END IF;
  RETURN st;
END;
$$;

-- The level in force: the manual override if one is set, else the measured one.
CREATE OR REPLACE FUNCTION public.load_shed_level() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cfg jsonb := load_shed_config(); st load_shed_state%ROWTYPE;
BEGIN
  IF NOT (cfg->>'enabled')::boolean THEN RETURN 'normal'; END IF;
  IF cfg->>'mode' = 'force_normal' THEN RETURN 'normal'; END IF;
  IF cfg->>'mode' = 'force_shed' THEN RETURN 'critical'; END IF;
  st := load_shed_probe();
  RETURN st.level;
END;
$$;

-- ── gate: may this background job run now? ──────────────────────────────────────────────────
-- Per job (config.groups.<id>): mode 'auto' (follow the database) | 'run' (never hold back) | 'pause' (always hold back);
-- from 'busy' | 'critical' = the level at which 'auto' holds it back. Default: 'busy', except admin-alerts: 'critical'.
CREATE OR REPLACE FUNCTION public.load_shed_allows(p_group text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cfg jsonb := load_shed_config(); g jsonb := coalesce(cfg->'groups'->p_group, '{}'::jsonb);
  ov text := coalesce(g->>'mode', 'auto'); lvl text; need int; have int; ok boolean;
BEGIN
  IF NOT (cfg->>'enabled')::boolean OR ov = 'run' THEN RETURN true; END IF;
  IF ov = 'pause' THEN
    INSERT INTO load_shed_log (kind, group_name, detail) VALUES ('skip', p_group, 'paused by you');
    RETURN false;
  END IF;
  lvl := load_shed_level();
  need := CASE coalesce(g->>'from', CASE WHEN p_group = 'admin-alerts' THEN 'critical' ELSE 'busy' END) WHEN 'critical' THEN 2 ELSE 1 END;
  have := CASE lvl WHEN 'critical' THEN 2 WHEN 'busy' THEN 1 ELSE 0 END;
  ok := have < need;
  IF NOT ok THEN
    INSERT INTO load_shed_log (kind, level, group_name, detail) VALUES ('skip', lvl, p_group, 'held back: database ' || lvl);
  END IF;
  RETURN ok;
END;
$$;

-- ── capacity: how many applications may start now ────────────────────────────────────────────
-- NULL in, NULL out when nothing is limited (the claim then uses the dashboard's own concurrency).
-- config.dispatchBusyPercent (default 50): share of the usual number allowed while busy.
-- config.dispatchCriticalMax (default 1): most allowed to start while critical.
CREATE OR REPLACE FUNCTION public.load_shed_capacity(p_max int DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cfg jsonb := load_shed_config(); g jsonb := coalesce(cfg->'groups'->'dispatch', '{}'::jsonb);
  ov text := coalesce(g->>'mode', 'auto'); lvl text; n int;
BEGIN
  IF NOT (cfg->>'enabled')::boolean OR ov = 'run' THEN RETURN p_max; END IF;
  IF ov = 'pause' THEN RETURN 0; END IF;
  lvl := load_shed_level();
  IF lvl = 'normal' THEN RETURN p_max; END IF;
  n := coalesce(p_max, (SELECT (ui_preferences->>'maxConcurrent')::int FROM settings LIMIT 1), 5);
  RETURN CASE WHEN lvl = 'critical' THEN least(coalesce((cfg->>'dispatchCriticalMax')::int, 1), n)
              ELSE greatest(1, ceil(n * coalesce((cfg->>'dispatchBusyPercent')::numeric, 50) / 100.0)::int) END;
END;
$$;

-- ── everything the Settings card needs, in one call ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.load_shed_status() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE st load_shed_state%ROWTYPE; eff text;
BEGIN
  PERFORM load_shed_probe();                        -- always show the real reading, even with an override on
  eff := load_shed_level();
  SELECT * INTO st FROM load_shed_state WHERE id = 1;
  RETURN jsonb_build_object(
    'config', load_shed_config(),
    'effective', eff,
    'state', to_jsonb(st),
    'skips24h', coalesce((SELECT jsonb_object_agg(group_name, n) FROM (
        SELECT group_name, count(*) n FROM load_shed_log WHERE kind = 'skip' AND at > now() - interval '24 hours' GROUP BY 1) s), '{}'::jsonb),
    'lastSkip', coalesce((SELECT jsonb_object_agg(group_name, at) FROM (
        SELECT group_name, max(at) at FROM load_shed_log WHERE kind = 'skip' GROUP BY 1) s), '{}'::jsonb),
    'log', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM (
        SELECT at, kind, level, group_name, detail FROM load_shed_log ORDER BY at DESC LIMIT 40) l), '[]'::jsonb),
    'gatedJobs', coalesce((SELECT jsonb_agg(jobname ORDER BY jobname) FROM load_shed_cron_backup), '[]'::jsonb)
  );
END;
$$;

-- ── wrap scheduled jobs so they check the gate first (reversible) ────────────────────────────
-- jobname -> job id: process-job-sync -> job-sync, process-sync -> company-sync, refresh-job-feeds-cron -> feed-refresh,
--                    user-platforms -> user-platforms, generate-iris-reports-daily -> daily-reports, admin-notify -> admin-alerts
CREATE OR REPLACE FUNCTION public.load_shed_gate_cron(p_enable boolean DEFAULT true) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, cron AS $$
DECLARE
  m constant jsonb := '{"process-job-sync":"job-sync","process-sync":"company-sync","refresh-job-feeds-cron":"feed-refresh","user-platforms":"user-platforms","generate-iris-reports-daily":"daily-reports","admin-notify":"admin-alerts"}';
  j record; body text; out text[] := '{}';
BEGIN
  FOR j IN SELECT jobid, jobname, command FROM cron.job WHERE jobname IN (SELECT jsonb_object_keys(m)) LOOP
    IF p_enable THEN
      IF j.command ILIKE '%load_shed_allows%' THEN CONTINUE; END IF;                        -- already gated
      body := regexp_replace(regexp_replace(btrim(j.command), ';\s*$', ''), '^\s*select\s', 'PERFORM ', 'i');
      IF body !~* '^PERFORM ' OR position('$lsg$' in body) > 0 THEN CONTINUE; END IF;     -- unexpected shape: leave alone
      INSERT INTO load_shed_cron_backup (jobname, command) VALUES (j.jobname, j.command) ON CONFLICT DO NOTHING;
      PERFORM cron.alter_job(j.jobid, command := format('DO $lsg$ BEGIN IF public.load_shed_allows(%L) THEN %s; END IF; END $lsg$;', m->>j.jobname, body));
      out := out || j.jobname;
    ELSE
      SELECT command INTO body FROM load_shed_cron_backup WHERE jobname = j.jobname;
      IF body IS NOT NULL THEN
        PERFORM cron.alter_job(j.jobid, command := body);
        DELETE FROM load_shed_cron_backup WHERE jobname = j.jobname;
        out := out || j.jobname;
      END IF;
    END IF;
  END LOOP;
  RETURN out;
END;
$$;

REVOKE ALL ON FUNCTION public.load_shed_config(), public.load_shed_probe(int,int,int), public.load_shed_level(), public.load_shed_allows(text),
  public.load_shed_capacity(int), public.load_shed_status(), public.load_shed_gate_cron(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.load_shed_config(), public.load_shed_probe(int,int,int), public.load_shed_level(), public.load_shed_allows(text),
  public.load_shed_capacity(int), public.load_shed_status(), public.load_shed_gate_cron(boolean) TO service_role;
