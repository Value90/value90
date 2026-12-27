-- Run once in the Supabase SQL editor after applying 20261212_automation_notifications.sql.
-- Supabase pg_cron uses the three-argument schedule(name, cron, command) form
-- and UTC. Paired UTC jobs plus local-time guards handle Madrid DST without
-- changing cron.timezone or touching the monthly market job.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
DO $$
DECLARE v_url text; v_secret text; v_job_id bigint;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'value90_app_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'value90_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE EXCEPTION 'Configura value90_app_url y value90_cron_secret en Supabase Vault.';
  END IF;
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname LIKE 'value90-highlightly-%' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule('value90-highlightly-match-sync-summer', '30 21 * * *',
    format($command$SELECT net.http_get(url := %L, headers := jsonb_build_object('Authorization', %L));$command$,
      rtrim(v_url, '/') || '/api/admin/sports/scheduled-sync', 'Bearer ' || v_secret));
  PERFORM cron.schedule('value90-highlightly-match-sync-winter', '30 22 * * *',
    format($command$SELECT net.http_get(url := %L, headers := jsonb_build_object('Authorization', %L));$command$,
      rtrim(v_url, '/') || '/api/admin/sports/scheduled-sync', 'Bearer ' || v_secret));
  PERFORM cron.schedule('value90-highlightly-monthly-calendar-summer', '15 22 * * *',
    format($command$SELECT net.http_get(url := %L, headers := jsonb_build_object('Authorization', %L));$command$,
      rtrim(v_url, '/') || '/api/admin/sports/monthly-calendar', 'Bearer ' || v_secret));
  PERFORM cron.schedule('value90-highlightly-monthly-calendar-winter', '15 23 * * *',
    format($command$SELECT net.http_get(url := %L, headers := jsonb_build_object('Authorization', %L));$command$,
      rtrim(v_url, '/') || '/api/admin/sports/monthly-calendar', 'Bearer ' || v_secret));
END $$;
