-- Durable, bounded retries for missing V90 calculations. Only service_role may use it.
CREATE TABLE IF NOT EXISTS public.v90_retry_queue (
  match_id bigint PRIMARY KEY REFERENCES public.matches(id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.v90_retry_queue ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.v90_retry_queue TO service_role;
CREATE INDEX IF NOT EXISTS v90_retry_due_idx ON public.v90_retry_queue(next_attempt_at);

CREATE OR REPLACE FUNCTION public.claim_v90_retries(p_limit integer DEFAULT 2)
RETURNS TABLE(match_id bigint, season_id bigint, competition_id bigint, home_team_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public.v90_retry_queue (match_id)
  SELECT DISTINCT m.id
  FROM public.matches m
  JOIN public.competitions c ON c.id = m.competition_id AND c.active
  JOIN public.participations p ON p.match_id = m.id AND p.minutes_played > 0
  LEFT JOIN public.fact_player_v90_match f ON f.participation_id = p.id
    AND f.active AND f.status = 'CALCULATED' AND f.v90_match IS NOT NULL
  WHERE m.status = 'Jugado' AND f.id IS NULL
  ON CONFLICT ON CONSTRAINT v90_retry_queue_pkey DO NOTHING;

  RETURN QUERY
  WITH due AS (
    SELECT q.match_id FROM public.v90_retry_queue q
    WHERE q.next_attempt_at <= now() AND (q.lease_until IS NULL OR q.lease_until < now())
    ORDER BY q.next_attempt_at, q.match_id
    FOR UPDATE SKIP LOCKED LIMIT greatest(1, least(p_limit, 5))
  ), claimed AS (
    UPDATE public.v90_retry_queue q SET lease_until = now() + interval '10 minutes',
      attempts = q.attempts + 1, updated_at = now()
    FROM due WHERE q.match_id = due.match_id RETURNING q.match_id
  )
  SELECT m.id, m.season_id, m.competition_id, m.home_team_id
  FROM claimed JOIN public.matches m ON m.id = claimed.match_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_v90_retry(p_match_id bigint, p_error text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE incomplete boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.participations p
    WHERE p.match_id = p_match_id AND p.minutes_played > 0
      AND NOT EXISTS (SELECT 1 FROM public.fact_player_v90_match f
        WHERE f.participation_id = p.id AND f.active AND f.status = 'CALCULATED'
          AND f.v90_match IS NOT NULL)
  ) INTO incomplete;
  IF NOT incomplete THEN
    DELETE FROM public.v90_retry_queue WHERE match_id = p_match_id;
    RETURN true;
  END IF;
  UPDATE public.v90_retry_queue SET lease_until = NULL,
    next_attempt_at = now() + make_interval(mins => least(1440, 20 * (2 ^ least(attempts - 1, 7))::integer)),
    last_error = left(coalesce(p_error, 'Quedan participaciones sin calcular.'), 1000),
    updated_at = now()
  WHERE match_id = p_match_id;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_v90_retries(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_v90_retry(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_v90_retries(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_v90_retry(bigint, text) TO service_role;
