-- Migration 111: where the database load is, now and over time.
--   load_samples        one pressure reading per minute (kept 14 days), written by load_shed_probe
--   load_now()          connections and running queries grouped by who holds them, right now
--   load_top_queries()  the queries that used the most database time (since the stats were last reset)
--   load_history(h)     pressure over the last h hours, bucketed
-- Read-only except the small history table. Nothing existing is changed.

-- Defaults corrected: on a calm day Supabase's own pooled connections already sit near 54%, so "calm" must be above that.
CREATE OR REPLACE FUNCTION public.load_shed_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled', true, 'mode', 'auto', 'busyAt', 75, 'criticalAt', 90,
                            'resumeBelow', 65, 'resumeAfterMin', 3, 'groups', '{}'::jsonb)
         || coalesce((SELECT value FROM site_switches WHERE key = 'load_shed'), '{}'::jsonb)
         || jsonb_build_object('enabled', coalesce((SELECT enabled FROM site_switches WHERE key = 'load_shed'), true));
$$;


CREATE TABLE IF NOT EXISTS public.load_samples (
  at timestamptz NOT NULL DEFAULT now(),
  conns int, max_conns int, active int, waiting int, ratio numeric, level text
);
CREATE INDEX IF NOT EXISTS idx_load_samples_at ON public.load_samples (at DESC);
ALTER TABLE public.load_samples ENABLE ROW LEVEL SECURITY;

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
  -- One history point per minute (kept 14 days), so the dashboard can graph pressure over time.
  INSERT INTO load_samples (conns, max_conns, active, waiting, ratio, level)
  SELECT v_conns, v_max, v_active, v_waiting, v_ratio, nxt
   WHERE p_conns IS NULL AND NOT EXISTS (SELECT 1 FROM load_samples WHERE at > now() - interval '50 seconds');
  IF extract(minute FROM now()) = 0 AND p_conns IS NULL THEN DELETE FROM load_samples WHERE at < now() - interval '14 days'; END IF;
  IF nxt <> prior THEN
    INSERT INTO load_shed_log (kind, level, detail) VALUES ('level', nxt, format('%s -> %s: %s', prior, nxt, v_reason));
    DELETE FROM load_shed_log WHERE at < now() - interval '7 days';
  END IF;
  RETURN st;
END;
$$;


CREATE OR REPLACE FUNCTION public.load_now() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH a AS (
    SELECT coalesce(nullif(application_name, ''), usename, 'unknown') AS app, usename, state, wait_event_type, query_start, query
      FROM pg_stat_activity
     WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()
       AND coalesce(application_name, '') NOT ILIKE 'realtime%' AND coalesce(query, '') NOT ILIKE 'START_REPLICATION%'
  )
  SELECT jsonb_build_object(
    'byApp', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'conns')::int DESC) FROM (
        SELECT jsonb_build_object('app', app, 'conns', count(*), 'active', count(*) FILTER (WHERE state = 'active'),
                                  'idleInTx', count(*) FILTER (WHERE state LIKE 'idle in transaction%'),
                                  'longestS', coalesce(max(extract(epoch FROM now() - query_start)) FILTER (WHERE state = 'active'), 0)::int) x
          FROM a GROUP BY app) t), '[]'::jsonb),
    'running', coalesce((SELECT jsonb_agg(r) FROM (
        SELECT jsonb_build_object('app', app, 'seconds', extract(epoch FROM now() - query_start)::int, 'waiting', wait_event_type = 'Lock',
                                  'query', left(regexp_replace(query, '\s+', ' ', 'g'), 140)) r
          FROM a WHERE state = 'active' ORDER BY query_start LIMIT 8) t), '[]'::jsonb),
    'total', (SELECT count(*) FROM a),
    'active', (SELECT count(*) FROM a WHERE state = 'active'),
    'max', current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int
  );
$$;

CREATE OR REPLACE FUNCTION public.load_top_queries(p_limit int DEFAULT 12) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (
    SELECT left(regexp_replace(query, '\s+', ' ', 'g'), 180) AS q, calls, total_exec_time AS total_ms, mean_exec_time AS mean_ms,
           rows, shared_blks_read AS blks_read
      FROM extensions.pg_stat_statements
     WHERE query NOT ILIKE '%pg_stat_statements%' AND query NOT ILIKE 'COMMIT%' AND query NOT ILIKE 'BEGIN%'
  ), t AS (SELECT sum(total_ms) AS all_ms FROM s)
  SELECT jsonb_build_object(
    'since', (SELECT stats_reset FROM extensions.pg_stat_statements_info),
    'totalSeconds', (SELECT round(all_ms::numeric / 1000) FROM t),
    'rows', coalesce((SELECT jsonb_agg(r) FROM (
        SELECT jsonb_build_object('query', q, 'calls', calls, 'totalSeconds', round(total_ms::numeric / 1000), 'meanMs', round(mean_ms::numeric),
                                  'sharePct', round((100 * total_ms / nullif((SELECT all_ms FROM t), 0))::numeric, 1), 'blocksRead', blks_read) r
          FROM s ORDER BY total_ms DESC LIMIT least(greatest(p_limit, 1), 30)) z), '[]'::jsonb));
$$;

CREATE OR REPLACE FUNCTION public.load_history(p_hours int DEFAULT 24) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (SELECT CASE WHEN p_hours <= 1 THEN 1 WHEN p_hours <= 6 THEN 5 WHEN p_hours <= 24 THEN 15 ELSE 60 END AS mins)
  SELECT coalesce(jsonb_agg(jsonb_build_object('at', b, 'avgPct', avg_pct, 'maxPct', max_pct, 'maxActive', max_active, 'peakLevel', lvl) ORDER BY b), '[]'::jsonb)
    FROM (
      SELECT date_bin(make_interval(mins => (SELECT mins FROM p)), at, timestamptz '2000-01-01') AS b,
             round(avg(ratio), 1) AS avg_pct, max(ratio) AS max_pct, max(active) AS max_active,
             CASE WHEN bool_or(level = 'critical') THEN 'critical' WHEN bool_or(level = 'busy') THEN 'busy' ELSE 'normal' END AS lvl
        FROM load_samples WHERE at > now() - make_interval(hours => least(greatest(p_hours, 1), 336))
       GROUP BY 1) t;
$$;

REVOKE ALL ON FUNCTION public.load_now(), public.load_top_queries(int), public.load_history(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.load_now(), public.load_top_queries(int), public.load_history(int) TO service_role;
