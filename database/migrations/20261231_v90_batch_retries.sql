-- Claim larger bounded batches. Skip stale queue entries whose calculations
-- already completed through another process.
CREATE OR REPLACE FUNCTION public.claim_v90_retries(p_limit integer DEFAULT 25)
RETURNS TABLE(match_id bigint, season_id bigint, competition_id bigint, home_team_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  INSERT INTO public.v90_retry_queue(match_id)
  SELECT m.id FROM public.matches m
  JOIN public.competitions c ON c.id=m.competition_id AND c.active
  WHERE m.status='Jugado'
    AND NOT EXISTS (SELECT 1 FROM public.v90_retry_queue q WHERE q.match_id=m.id)
    AND EXISTS (
      SELECT 1 FROM public.participations p WHERE p.match_id=m.id AND p.minutes_played>0
      AND NOT EXISTS (SELECT 1 FROM public.fact_player_v90_match f
        WHERE f.participation_id=p.id AND f.active AND f.status='CALCULATED' AND f.v90_match IS NOT NULL)
    )
  ORDER BY m.date,m.id LIMIT 250
  ON CONFLICT ON CONSTRAINT v90_retry_queue_pkey DO NOTHING;

  RETURN QUERY
  WITH due AS (
    SELECT q.match_id FROM public.v90_retry_queue q
    JOIN public.matches m ON m.id=q.match_id
    WHERE q.next_attempt_at<=now() AND (q.lease_until IS NULL OR q.lease_until<now())
      AND m.status='Jugado'
      AND EXISTS (
        SELECT 1 FROM public.participations p WHERE p.match_id=q.match_id AND p.minutes_played>0
        AND NOT EXISTS (SELECT 1 FROM public.fact_player_v90_match f
          WHERE f.participation_id=p.id AND f.active AND f.status='CALCULATED' AND f.v90_match IS NOT NULL)
      )
    ORDER BY q.next_attempt_at,m.date,q.match_id
    FOR UPDATE OF q SKIP LOCKED LIMIT greatest(1,least(p_limit,25))
  ), claimed AS (
    UPDATE public.v90_retry_queue q SET lease_until=now()+interval '10 minutes',
      attempts=q.attempts+1,updated_at=now()
    FROM due WHERE q.match_id=due.match_id RETURNING q.match_id
  )
  SELECT m.id,m.season_id,m.competition_id,m.home_team_id
  FROM claimed JOIN public.matches m ON m.id=claimed.match_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_v90_retries(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_v90_retries(integer) TO service_role;

-- Reuse the existing Vault secrets and run the bounded worker every five minutes.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name='value90_app_url')
    OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name='value90_cron_secret') THEN
    RAISE EXCEPTION 'Faltan los secretos existentes de Value90 en Vault';
  END IF;
  PERFORM cron.schedule('value90-v90-retry','*/5 * * * *',$job$
    SELECT net.http_get(
      url := (SELECT rtrim(decrypted_secret,'/') FROM vault.decrypted_secrets WHERE name='value90_app_url')
        || '/api/admin/own-ratings/retry',
      headers := jsonb_build_object('Authorization','Bearer ' ||
        (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='value90_cron_secret')),
      timeout_milliseconds := 240000
    );
  $job$);
END $$;
