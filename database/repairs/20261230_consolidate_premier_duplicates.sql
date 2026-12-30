-- Production repair. Private snapshots preserve the original records.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';
LOCK TABLE public.teams, public.matches, public.participations,
  public.hist_player_teams, public.hist_team_competitions,
  public.external_player_mappings, public.external_team_mappings,
  public.fact_player_v90_match, public.player_market_values,
  public.player_market_value_history IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (VALUES
      (41,'Coventry City FC.',183,'Coventry',1146230),
      (38,'Hull City Association FC.',182,'Hull City',55248),
      (37,'Ipswich Town FC.',181,'Ipswich',49291),
      (36,'Leeds United FC.',178,'Leeds',54397),
      (32,'Tottenham Hotspur FC.',119,'Tottenham',40781)
    ) AS p(src,src_name,dst,dst_name,highlightly_id)
    LEFT JOIN public.teams s ON s.id=p.src AND s.name=p.src_name
    LEFT JOIN public.teams d ON d.id=p.dst AND d.name=p.dst_name
    LEFT JOIN public.external_team_mappings m ON m.team_id=p.dst
      AND m.provider='highlightly' AND m.external_team_id=p.highlightly_id
    WHERE s.id IS NULL OR d.id IS NULL OR m.team_id IS NULL
  ) THEN RAISE EXCEPTION 'Las fichas o los vínculos han cambiado'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.contype='f' AND c.confrelid='public.teams'::regclass
      AND (cardinality(c.conkey)<>1 OR c.conrelid NOT IN (
        'public.matches'::regclass,'public.participations'::regclass,
        'public.hist_player_teams'::regclass,'public.hist_team_competitions'::regclass,
        'public.external_player_mappings'::regclass,'public.external_team_mappings'::regclass,
        'public.fact_player_v90_match'::regclass,'public.player_market_values'::regclass,
        'public.player_market_value_history'::regclass))
  ) THEN RAISE EXCEPTION 'Existen referencias adicionales a equipos'; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid IN
    ('public.hist_player_teams'::regclass,'public.hist_team_competitions'::regclass)) THEN
    RAISE EXCEPTION 'Los historiales tienen referencias adicionales';
  END IF;
END $$;

CREATE SCHEMA value90_backup_premier_20261230;
REVOKE ALL ON SCHEMA value90_backup_premier_20261230 FROM PUBLIC;
CREATE TABLE value90_backup_premier_20261230.pairs AS SELECT * FROM (VALUES
  (41,183,'Coventry City','COV'),
  (38,182,'Hull City','HUL'),
  (37,181,'Ipswich Town','IPS'),
  (36,178,'Leeds United','LED'),
  (32,119,'Tottenham Hotspur','TOT')
) AS p(src,dst,name,short_name);
CREATE TABLE value90_backup_premier_20261230.teams AS SELECT * FROM public.teams WHERE id IN (SELECT src FROM value90_backup_premier_20261230.pairs UNION SELECT dst FROM value90_backup_premier_20261230.pairs);
CREATE TABLE value90_backup_premier_20261230.matches AS SELECT * FROM public.matches WHERE home_team_id IN (SELECT id FROM value90_backup_premier_20261230.teams) OR away_team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.participations AS SELECT * FROM public.participations WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.hist_player_teams AS SELECT * FROM public.hist_player_teams WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.hist_team_competitions AS SELECT * FROM public.hist_team_competitions WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.external_player_mappings AS SELECT * FROM public.external_player_mappings WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.external_team_mappings AS SELECT * FROM public.external_team_mappings WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.fact_player_v90_match AS SELECT * FROM public.fact_player_v90_match WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams) OR rival_team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.player_market_values AS SELECT * FROM public.player_market_values WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
CREATE TABLE value90_backup_premier_20261230.player_market_value_history AS SELECT * FROM public.player_market_value_history WHERE team_id IN (SELECT id FROM value90_backup_premier_20261230.teams);
REVOKE ALL ON ALL TABLES IN SCHEMA value90_backup_premier_20261230 FROM PUBLIC;

DO $$
DECLARE p record; r record; remaining bigint;
BEGIN
  FOR p IN SELECT * FROM value90_backup_premier_20261230.pairs LOOP
    IF EXISTS (SELECT 1 FROM public.matches WHERE
      (home_team_id=p.src AND away_team_id=p.dst) OR (home_team_id=p.dst AND away_team_id=p.src)) THEN
      RAISE EXCEPTION 'Un partido enfrenta las fichas % y %',p.src,p.dst;
    END IF;
    IF EXISTS (SELECT 1 FROM public.external_team_mappings a JOIN public.external_team_mappings b
      ON a.provider=b.provider WHERE a.team_id=p.src AND b.team_id=p.dst) THEN
      RAISE EXCEPTION 'Identificadores externos en conflicto para %',p.dst;
    END IF;
    UPDATE public.teams d SET
      short_name=p.short_name,
      country_id=coalesce(d.country_id,s.country_id),
      confederation=coalesce(d.confederation,s.confederation),
      city=coalesce(nullif(d.city,''),s.city),
      stadium=coalesce(nullif(d.stadium,''),s.stadium),
      foundation_year=coalesce(d.foundation_year,s.foundation_year),
      stadium_capacity=coalesce(d.stadium_capacity,s.stadium_capacity),
      competition_id=coalesce(d.competition_id,s.competition_id),
      highlightly_logo_url=coalesce(d.highlightly_logo_url,s.highlightly_logo_url,
        'https://highlightly.net/soccer/images/teams/' || m.external_team_id || '.png'),
      display_order=CASE WHEN coalesce(d.display_order,0)<=1 THEN s.display_order ELSE d.display_order END,
      active=d.active OR s.active
      FROM public.teams s, public.external_team_mappings m
      WHERE d.id=p.dst AND s.id=p.src AND m.team_id=d.id AND m.provider='highlightly';
    UPDATE public.hist_player_teams d SET active=d.active OR s.active,
      start_date=least(d.start_date,s.start_date),
      end_date=CASE WHEN (d.active AND d.end_date IS NULL) OR (s.active AND s.end_date IS NULL)
        THEN NULL ELSE greatest(d.end_date,s.end_date) END,
      shirt_number=CASE WHEN coalesce(d.shirt_number,0)=0 THEN s.shirt_number ELSE d.shirt_number END,
      position_id=coalesce(d.position_id,s.position_id)
      FROM public.hist_player_teams s WHERE s.team_id=p.src AND d.team_id=p.dst
        AND d.player_id=s.player_id AND d.season_id=s.season_id;
    DELETE FROM public.hist_player_teams s USING public.hist_player_teams d
      WHERE s.team_id=p.src AND d.team_id=p.dst AND d.player_id=s.player_id AND d.season_id=s.season_id;
    UPDATE public.hist_player_teams SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.hist_team_competitions d SET active=d.active OR s.active
      FROM public.hist_team_competitions s WHERE s.team_id=p.src AND d.team_id=p.dst
        AND d.competition_id=s.competition_id AND d.season_id=s.season_id;
    DELETE FROM public.hist_team_competitions s USING public.hist_team_competitions d
      WHERE s.team_id=p.src AND d.team_id=p.dst AND d.competition_id=s.competition_id AND d.season_id=s.season_id;
    UPDATE public.hist_team_competitions SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.matches SET home_team_id=p.dst WHERE home_team_id=p.src;
    UPDATE public.matches SET away_team_id=p.dst WHERE away_team_id=p.src;
    UPDATE public.participations SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.external_player_mappings SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.external_team_mappings SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.fact_player_v90_match SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.fact_player_v90_match SET rival_team_id=p.dst WHERE rival_team_id=p.src;
    UPDATE public.player_market_values SET team_id=p.dst WHERE team_id=p.src;
    UPDATE public.player_market_value_history SET team_id=p.dst WHERE team_id=p.src;
    FOR r IN SELECT c.conrelid::regclass AS relation,a.attname AS col
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
      WHERE c.contype='f' AND c.confrelid='public.teams'::regclass
    LOOP
      EXECUTE format('SELECT count(*) FROM %s WHERE %I=$1',r.relation,r.col) INTO remaining USING p.src;
      IF remaining<>0 THEN RAISE EXCEPTION 'Quedan referencias en %.%',r.relation,r.col; END IF;
    END LOOP;
    DELETE FROM public.teams WHERE id=p.src;
    UPDATE public.teams SET name=p.name WHERE id=p.dst;
  END LOOP;
END $$;
COMMIT;
