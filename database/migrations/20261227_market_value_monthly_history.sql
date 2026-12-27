BEGIN;

-- Preserve removed duplicate snapshots in an admin-only recovery table.
CREATE TABLE IF NOT EXISTS public.player_market_value_history_monthly_backup_20261227 AS
SELECT * FROM public.player_market_value_history WHERE false;

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY player_id, date_trunc('month', period_start)::date
           ORDER BY created_at DESC, id DESC
         ) AS row_number
  FROM public.player_market_value_history
), removed AS (
  DELETE FROM public.player_market_value_history AS history
  USING ranked
  WHERE history.id = ranked.id
    AND ranked.row_number > 1
  RETURNING history.*
)
INSERT INTO public.player_market_value_history_monthly_backup_20261227
SELECT * FROM removed;

CREATE UNIQUE INDEX IF NOT EXISTS player_market_value_history_player_period_uidx
  ON public.player_market_value_history (player_id, (date_trunc('month', period_start)::date));

CREATE OR REPLACE FUNCTION public.keep_latest_player_market_value_per_month()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.player_market_value_history
  WHERE player_id = NEW.player_id
    AND date_trunc('month', period_start)::date = date_trunc('month', NEW.period_start)::date;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS player_market_value_history_keep_latest_month ON public.player_market_value_history;
CREATE TRIGGER player_market_value_history_keep_latest_month
BEFORE INSERT ON public.player_market_value_history
FOR EACH ROW
EXECUTE FUNCTION public.keep_latest_player_market_value_per_month();

COMMIT;
