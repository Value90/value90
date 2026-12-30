-- Production repair. Keep a private copy of both original records and references.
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
  IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id=187 AND name='SL Benfica')
    OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id=121 AND name='SL. Benfica') THEN
    RAISE EXCEPTION 'Las fichas no coinciden con las esperadas';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.contype='f' AND c.confrelid='public.teams'::regclass
      AND (cardinality(c.conkey)<>1 OR c.conrelid NOT IN (
        'public.matches'::regclass, 'public.participations'::regclass,
        'public.hist_player_teams'::regclass, 'public.hist_team_competitions'::regclass,
        'public.external_player_mappings'::regclass, 'public.external_team_mappings'::regclass,
        'public.fact_player_v90_match'::regclass, 'public.player_market_values'::regclass,
        'public.player_market_value_history'::regclass))
  ) THEN RAISE EXCEPTION 'Existen referencias adicionales a equipos'; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f'
    AND confrelid IN ('public.hist_player_teams'::regclass,'public.hist_team_competitions'::regclass)) THEN
    RAISE EXCEPTION 'Los historiales tienen referencias adicionales';
  END IF;
  IF EXISTS (SELECT 1 FROM public.matches WHERE
    (home_team_id=187 AND away_team_id=121) OR (home_team_id=121 AND away_team_id=187)) THEN
    RAISE EXCEPTION 'Un partido enfrenta las dos fichas';
  END IF;
  IF EXISTS (SELECT 1 FROM public.external_team_mappings a JOIN public.external_team_mappings b
    ON a.provider=b.provider WHERE a.team_id=187 AND b.team_id=121) THEN
    RAISE EXCEPTION 'Hay identificadores externos en conflicto';
  END IF;
END $$;

CREATE SCHEMA value90_backup_benfica_20261230;
REVOKE ALL ON SCHEMA value90_backup_benfica_20261230 FROM PUBLIC;
CREATE TABLE value90_backup_benfica_20261230.teams AS SELECT * FROM public.teams WHERE id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.matches AS SELECT * FROM public.matches WHERE home_team_id IN (121,187) OR away_team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.participations AS SELECT * FROM public.participations WHERE team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.hist_player_teams AS SELECT * FROM public.hist_player_teams WHERE team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.hist_team_competitions AS SELECT * FROM public.hist_team_competitions WHERE team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.external_player_mappings AS SELECT * FROM public.external_player_mappings WHERE team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.external_team_mappings AS SELECT * FROM public.external_team_mappings WHERE team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.fact_player_v90_match AS SELECT * FROM public.fact_player_v90_match WHERE team_id IN (121,187) OR rival_team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.player_market_values AS SELECT * FROM public.player_market_values WHERE team_id IN (121,187);
CREATE TABLE value90_backup_benfica_20261230.player_market_value_history AS SELECT * FROM public.player_market_value_history WHERE team_id IN (121,187);
REVOKE ALL ON ALL TABLES IN SCHEMA value90_backup_benfica_20261230 FROM PUBLIC;

UPDATE public.teams dst SET
  short_name=coalesce(nullif(dst.short_name,''),src.short_name),
  country_id=coalesce(dst.country_id,src.country_id),
  city=coalesce(nullif(dst.city,''),src.city),
  stadium=coalesce(nullif(dst.stadium,''),src.stadium),
  foundation_year=coalesce(dst.foundation_year,src.foundation_year),
  stadium_capacity=coalesce(dst.stadium_capacity,src.stadium_capacity),
  competition_id=coalesce(dst.competition_id,src.competition_id),
  highlightly_logo_url=coalesce(dst.highlightly_logo_url,src.highlightly_logo_url)
FROM public.teams src WHERE dst.id=121 AND src.id=187;

UPDATE public.hist_player_teams dst SET
  active=dst.active OR src.active,
  start_date=least(dst.start_date,src.start_date),
  end_date=CASE WHEN (dst.active AND dst.end_date IS NULL) OR (src.active AND src.end_date IS NULL)
    THEN NULL ELSE greatest(dst.end_date,src.end_date) END,
  shirt_number=CASE WHEN coalesce(dst.shirt_number,0)=0 THEN src.shirt_number ELSE dst.shirt_number END,
  position_id=coalesce(dst.position_id,src.position_id)
FROM public.hist_player_teams src WHERE src.team_id=187 AND dst.team_id=121
  AND dst.player_id=src.player_id AND dst.season_id=src.season_id;
DELETE FROM public.hist_player_teams src USING public.hist_player_teams dst
WHERE src.team_id=187 AND dst.team_id=121 AND dst.player_id=src.player_id AND dst.season_id=src.season_id;
UPDATE public.hist_player_teams SET team_id=121 WHERE team_id=187;
UPDATE public.hist_team_competitions dst SET active=dst.active OR src.active
FROM public.hist_team_competitions src WHERE src.team_id=187 AND dst.team_id=121
  AND dst.competition_id=src.competition_id AND dst.season_id=src.season_id;
DELETE FROM public.hist_team_competitions src USING public.hist_team_competitions dst
WHERE src.team_id=187 AND dst.team_id=121 AND dst.competition_id=src.competition_id AND dst.season_id=src.season_id;
UPDATE public.hist_team_competitions SET team_id=121 WHERE team_id=187;
UPDATE public.matches SET home_team_id=121 WHERE home_team_id=187;
UPDATE public.matches SET away_team_id=121 WHERE away_team_id=187;
UPDATE public.participations SET team_id=121 WHERE team_id=187;
UPDATE public.external_player_mappings SET team_id=121 WHERE team_id=187;
UPDATE public.external_team_mappings SET team_id=121 WHERE team_id=187;
UPDATE public.fact_player_v90_match SET team_id=121 WHERE team_id=187;
UPDATE public.fact_player_v90_match SET rival_team_id=121 WHERE rival_team_id=187;
UPDATE public.player_market_values SET team_id=121 WHERE team_id=187;
UPDATE public.player_market_value_history SET team_id=121 WHERE team_id=187;

DO $$
DECLARE r record; remaining bigint;
BEGIN
  FOR r IN SELECT c.conrelid::regclass AS relation,a.attname AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid='public.teams'::regclass
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I=187',r.relation,r.col) INTO remaining;
    IF remaining<>0 THEN RAISE EXCEPTION 'Quedan referencias en %.%',r.relation,r.col; END IF;
  END LOOP;
END $$;
DELETE FROM public.teams WHERE id=187;
UPDATE public.teams SET name='SL Benfica' WHERE id=121;
COMMIT;
