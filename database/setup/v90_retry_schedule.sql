-- Uses the existing Value90 application URL and cron secret in Supabase Vault.
-- The job only retries local calculations and does not call the sports provider.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'value90_app_url')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'value90_cron_secret') THEN
    RAISE EXCEPTION 'Faltan los secretos existentes de Value90 en Vault.';
  END IF;
  PERFORM cron.schedule(
    'value90-v90-retry', '*/20 * * * *',
    $job$
      SELECT net.http_get(
        url := (SELECT rtrim(decrypted_secret, '/') FROM vault.decrypted_secrets WHERE name = 'value90_app_url')
          || '/api/admin/own-ratings/retry',
        headers := jsonb_build_object('Authorization', 'Bearer ' ||
          (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'value90_cron_secret')),
        timeout_milliseconds := 240000
      );
    $job$
  );
END;
$$;
