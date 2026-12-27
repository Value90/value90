-- Run in the Supabase SQL editor as one transaction.
-- Backups remain in the private schema after commit.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';

LOCK TABLE public.teams, public.matches, public.participations,
  public.hist_player_teams, public.hist_team_competitions,
  public.external_player_mappings, public.external_team_mappings,
  public.fact_player_v90_match, public.player_market_values,
  public.player_market_value_history IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id = 123 AND name = 'Juventus')
    OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id = 184 AND name = 'Juventus de Turín')
    OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id = 118 AND name = 'Atalanta')
    OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id = 185 AND name = 'Atalanta Bergamasca Calcio') THEN
    RAISE EXCEPTION 'Las fichas no coinciden con las esperadas';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confrelid = 'public.teams'::regclass
      AND (cardinality(c.conkey) <> 1 OR c.conrelid NOT IN (
        'public.matches'::regclass, 'public.participations'::regclass,
        'public.hist_player_teams'::regclass, 'public.hist_team_competitions'::regclass,
        'public.external_player_mappings'::regclass, 'public.external_team_mappings'::regclass,
        'public.fact_player_v90_match'::regclass, 'public.player_market_values'::regclass,
        'public.player_market_value_history'::regclass))
  ) THEN RAISE EXCEPTION 'Hay referencias adicionales a equipos'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.contype = 'f'
      AND c.confrelid IN ('public.hist_player_teams'::regclass, 'public.hist_team_competitions'::regclass)
  ) THEN RAISE EXCEPTION 'Los historiales tienen referencias adicionales'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.matches WHERE
      (home_team_id IN (123,184) AND away_team_id IN (123,184))
      OR (home_team_id IN (118,185) AND away_team_id IN (118,185))
  ) THEN RAISE EXCEPTION 'Un partido enfrenta las dos fichas del mismo equipo'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.external_team_mappings a
    JOIN public.external_team_mappings b ON a.provider = b.provider
    WHERE (a.team_id = 123 AND b.team_id = 184) OR (a.team_id = 118 AND b.team_id = 185)
  ) THEN RAISE EXCEPTION 'Hay identificadores externos en conflicto'; END IF;
END $$;

CREATE SCHEMA value90_backup_teams_20261227;
REVOKE ALL ON SCHEMA value90_backup_teams_20261227 FROM PUBLIC;
CREATE TABLE value90_backup_teams_20261227.teams AS
  SELECT * FROM public.teams WHERE id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.matches AS
  SELECT * FROM public.matches WHERE home_team_id IN (118,123,184,185) OR away_team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.participations AS
  SELECT * FROM public.participations WHERE team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.hist_player_teams AS
  SELECT * FROM public.hist_player_teams WHERE team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.hist_team_competitions AS
  SELECT * FROM public.hist_team_competitions WHERE team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.external_player_mappings AS
  SELECT * FROM public.external_player_mappings WHERE team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.external_team_mappings AS
  SELECT * FROM public.external_team_mappings WHERE team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.fact_player_v90_match AS
  SELECT * FROM public.fact_player_v90_match WHERE team_id IN (118,123,184,185) OR rival_team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.player_market_values AS
  SELECT * FROM public.player_market_values WHERE team_id IN (118,123,184,185);
CREATE TABLE value90_backup_teams_20261227.player_market_value_history AS
  SELECT * FROM public.player_market_value_history WHERE team_id IN (118,123,184,185);
REVOKE ALL ON ALL TABLES IN SCHEMA value90_backup_teams_20261227 FROM PUBLIC;

-- Combine overlapping player histories before moving the remaining rows.
WITH pairs(old_id, keep_id) AS (VALUES (123,184),(118,185))
UPDATE public.hist_player_teams dst SET
  active = dst.active OR src.active,
  start_date = least(dst.start_date, src.start_date),
  end_date = CASE WHEN (dst.active AND dst.end_date IS NULL) OR (src.active AND src.end_date IS NULL)
    THEN NULL ELSE greatest(dst.end_date, src.end_date) END,
  shirt_number = CASE WHEN dst.shirt_number = 0 THEN src.shirt_number ELSE dst.shirt_number END
FROM public.hist_player_teams src, pairs p
WHERE src.team_id = p.old_id AND dst.team_id = p.keep_id
  AND dst.player_id = src.player_id AND dst.season_id = src.season_id;
WITH pairs(old_id, keep_id) AS (VALUES (123,184),(118,185))
DELETE FROM public.hist_player_teams src USING public.hist_player_teams dst, pairs p
WHERE src.team_id = p.old_id AND dst.team_id = p.keep_id
  AND dst.player_id = src.player_id AND dst.season_id = src.season_id;
UPDATE public.hist_player_teams SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END
WHERE team_id IN (123,118);

WITH pairs(old_id, keep_id) AS (VALUES (123,184),(118,185))
UPDATE public.hist_team_competitions dst SET active = dst.active OR src.active
FROM public.hist_team_competitions src, pairs p
WHERE src.team_id = p.old_id AND dst.team_id = p.keep_id
  AND dst.competition_id = src.competition_id AND dst.season_id = src.season_id;
WITH pairs(old_id, keep_id) AS (VALUES (123,184),(118,185))
DELETE FROM public.hist_team_competitions src USING public.hist_team_competitions dst, pairs p
WHERE src.team_id = p.old_id AND dst.team_id = p.keep_id
  AND dst.competition_id = src.competition_id AND dst.season_id = src.season_id;
UPDATE public.hist_team_competitions SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END
WHERE team_id IN (123,118);

UPDATE public.matches SET home_team_id = CASE home_team_id WHEN 123 THEN 184 ELSE 185 END WHERE home_team_id IN (123,118);
UPDATE public.matches SET away_team_id = CASE away_team_id WHEN 123 THEN 184 ELSE 185 END WHERE away_team_id IN (123,118);
UPDATE public.participations SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END WHERE team_id IN (123,118);
UPDATE public.external_player_mappings SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END WHERE team_id IN (123,118);
UPDATE public.external_team_mappings SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END WHERE team_id IN (123,118);
UPDATE public.fact_player_v90_match SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END WHERE team_id IN (123,118);
UPDATE public.fact_player_v90_match SET rival_team_id = CASE rival_team_id WHEN 123 THEN 184 ELSE 185 END WHERE rival_team_id IN (123,118);
UPDATE public.player_market_values SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END WHERE team_id IN (123,118);
UPDATE public.player_market_value_history SET team_id = CASE team_id WHEN 123 THEN 184 ELSE 185 END WHERE team_id IN (123,118);

-- Verify all live foreign-key references before deleting the redundant teams.
DO $$
DECLARE r record; remaining bigint;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS relation, a.attname AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.teams'::regclass
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I IN (123,118)', r.relation, r.col) INTO remaining;
    IF remaining <> 0 THEN RAISE EXCEPTION 'Quedan referencias en %.%', r.relation, r.col; END IF;
  END LOOP;
END $$;
DELETE FROM public.teams WHERE id IN (123,118);
COMMIT;
