-- Retry unfinalized Highlightly matches throughout the week.
-- The endpoint selects only mappings whose retry time has arrived, so this
-- schedule does not spend provider calls when no match needs an update.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

DO $$
DECLARE
  v_job_id bigint;
  v_url text;
  v_secret text;
BEGIN
  SELECT rtrim(decrypted_secret, '/') INTO v_url
  FROM vault.decrypted_secrets
  WHERE name = 'value90_app_url';
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'value90_cron_secret';

  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE EXCEPTION 'Faltan value90_app_url o value90_cron_secret en Supabase Vault.';
  END IF;

  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname LIKE 'value90-highlightly-%'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'value90-highlightly-automatic-sync',
    '*/20 * * * *',
    format(
      $job$SELECT net.http_post(url := %L, headers := jsonb_build_object('Authorization', %L, 'Content-Type', 'application/json'), body := '{}'::jsonb, timeout_milliseconds := 240000);$job$,
      v_url || '/api/admin/sports/scheduled-sync?scope=all',
      'Bearer ' || v_secret
    )
  );
END;
$$;
