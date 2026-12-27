-- Manual repair for the production Juventus records 123 and 184.
-- Review before running. The backup schema is retained after commit.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id = 123 AND name = 'Juventus' AND active = false)
    OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id = 184 AND name = 'Juventus de Turín' AND active = true) THEN
    RAISE EXCEPTION 'Las fichas de Juventus no coinciden con las esperadas';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confrelid = 'public.teams'::regclass
      AND c.conrelid NOT IN ('public.matches'::regclass, 'public.participations'::regclass,
        'public.hist_player_teams'::regclass, 'public.hist_team_competitions'::regclass,
        'public.external_player_mappings'::regclass, 'public.external_team_mappings'::regclass,
        'public.fact_player_v90_match'::regclass, 'public.player_market_values'::regclass,
        'public.player_market_value_history'::regclass)
  ) THEN
    RAISE EXCEPTION 'Existen referencias adicionales a equipos que requieren revisión';
  END IF;
END $$;

LOCK TABLE public.matches, public.participations, public.hist_player_teams,
  public.hist_team_competitions, public.external_player_mappings, public.external_team_mappings,
  public.fact_player_v90_match, public.player_market_values, public.player_market_value_history
  IN SHARE ROW EXCLUSIVE MODE;

CREATE SCHEMA value90_backup_juventus_20261227;
REVOKE ALL ON SCHEMA value90_backup_juventus_20261227 FROM PUBLIC;
CREATE TABLE value90_backup_juventus_20261227.matches AS
  SELECT * FROM public.matches WHERE home_team_id = 123 OR away_team_id = 123;
CREATE TABLE value90_backup_juventus_20261227.participations AS
  SELECT * FROM public.participations WHERE team_id = 123;
CREATE TABLE value90_backup_juventus_20261227.hist_player_teams AS
  SELECT * FROM public.hist_player_teams WHERE team_id IN (123, 184);
CREATE TABLE value90_backup_juventus_20261227.hist_team_competitions AS
  SELECT * FROM public.hist_team_competitions WHERE team_id IN (123, 184);
CREATE TABLE value90_backup_juventus_20261227.external_player_mappings AS
  SELECT * FROM public.external_player_mappings WHERE team_id = 123;
CREATE TABLE value90_backup_juventus_20261227.external_team_mappings AS
  SELECT * FROM public.external_team_mappings WHERE team_id = 123;
CREATE TABLE value90_backup_juventus_20261227.fact_player_v90_match AS
  SELECT * FROM public.fact_player_v90_match WHERE team_id = 123 OR rival_team_id = 123;
CREATE TABLE value90_backup_juventus_20261227.player_market_values AS
  SELECT * FROM public.player_market_values WHERE team_id = 123;
CREATE TABLE value90_backup_juventus_20261227.player_market_value_history AS
  SELECT * FROM public.player_market_value_history WHERE team_id = 123;
REVOKE ALL ON ALL TABLES IN SCHEMA value90_backup_juventus_20261227 FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.matches WHERE
    (home_team_id = 123 AND away_team_id = 184) OR (home_team_id = 184 AND away_team_id = 123)) THEN
    RAISE EXCEPTION 'Hay partidos que enfrentarían ambas fichas';
  END IF;
END $$;

-- Keep the existing canonical history when both records describe the same season.
DELETE FROM public.hist_player_teams old USING public.hist_player_teams canonical
WHERE old.team_id = 123 AND canonical.team_id = 184
  AND old.player_id = canonical.player_id AND old.season_id = canonical.season_id;
UPDATE public.hist_player_teams SET team_id = 184 WHERE team_id = 123;
DELETE FROM public.hist_team_competitions old USING public.hist_team_competitions canonical
WHERE old.team_id = 123 AND canonical.team_id = 184
  AND old.competition_id = canonical.competition_id AND old.season_id = canonical.season_id;
UPDATE public.hist_team_competitions SET team_id = 184 WHERE team_id = 123;
UPDATE public.matches SET home_team_id = 184 WHERE home_team_id = 123;
UPDATE public.matches SET away_team_id = 184 WHERE away_team_id = 123;
UPDATE public.participations SET team_id = 184 WHERE team_id = 123;
UPDATE public.external_player_mappings SET team_id = 184 WHERE team_id = 123;
UPDATE public.external_team_mappings SET team_id = 184 WHERE team_id = 123;
UPDATE public.fact_player_v90_match SET team_id = 184 WHERE team_id = 123;
UPDATE public.fact_player_v90_match SET rival_team_id = 184 WHERE rival_team_id = 123;
UPDATE public.player_market_values SET team_id = 184 WHERE team_id = 123;
UPDATE public.player_market_value_history SET team_id = 184 WHERE team_id = 123;
COMMIT;
