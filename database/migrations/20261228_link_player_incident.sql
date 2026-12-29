-- Resolve a player's pending match occurrences together. A failure rolls back
-- the whole link. Keep participation IDs when correcting a provisional player
-- so existing statistics and ratings retain their references.
BEGIN;
CREATE OR REPLACE FUNCTION public.value90_stat_count(value jsonb)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN value #>> '{}' ~ '^[0-9]{1,9}(\.[0-9]+)?$'
    THEN trunc((value #>> '{}')::numeric)::integer ELSE 0 END;
$$;

CREATE OR REPLACE FUNCTION public.value90_link_player_incident(
  p_provider text, p_key text, p_player bigint, p_position bigint,
  p_decision text, p_target_team bigint DEFAULT NULL, p_target_season bigint DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  m public.external_player_mappings%ROWTYPE;
  previous public.participations%ROWTYPE;
  target public.participations%ROWTYPE;
  pos bigint;
  minutes integer;
  entered integer;
  participation bigint;
  roster_count integer := 0;
  participation_count integer := 0;
  old_ids bigint[];
  old_id bigint;
  stamp timestamptz := now();
  s jsonb;
BEGIN
  IF p_decision NOT IN ('matched_existing', 'confirmed_new', 'updated_existing') THEN
    RAISE EXCEPTION 'Decisión no válida';
  END IF;
  -- Serialize links to the same player and lock the incident occurrences.
  PERFORM 1 FROM public.players WHERE id = p_player FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Jugador inexistente'; END IF;
  PERFORM 1 FROM public.external_player_mappings
    WHERE provider = p_provider AND external_player_key = p_key AND status = 'pending'
    ORDER BY match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La incidencia ya no está pendiente'; END IF;
  IF p_decision = 'updated_existing' AND NOT EXISTS (
    SELECT 1 FROM public.external_player_mappings WHERE provider = p_provider
      AND external_player_key = p_key AND status = 'pending'
      AND team_id = p_target_team AND season_id = p_target_season
  ) THEN RAISE EXCEPTION 'Equipo o temporada no válidos'; END IF;
  IF EXISTS (SELECT 1 FROM public.external_player_mappings WHERE provider = p_provider
    AND external_player_key = p_key AND status = 'pending' AND coalesce(p_position, position_id) IS NULL
  ) THEN RAISE EXCEPTION 'Falta la posición'; END IF;
  SELECT array_agg(DISTINCT player_id) FILTER (WHERE player_id IS NOT NULL AND player_id <> p_player)
    INTO old_ids FROM public.external_player_mappings
    WHERE provider = p_provider AND external_player_key = p_key AND status = 'pending';

  FOR m IN SELECT * FROM public.external_player_mappings WHERE provider = p_provider
    AND external_player_key = p_key AND status = 'pending' ORDER BY match_id
  LOOP
    pos := coalesce(m.position_id, p_position);
    SELECT * INTO previous FROM public.participations
      WHERE match_id = m.match_id AND player_id = m.player_id AND m.player_id <> p_player FOR UPDATE;
    SELECT * INTO target FROM public.participations
      WHERE match_id = m.match_id AND player_id = p_player FOR UPDATE;
    minutes := coalesce(previous.minutes_played, m.minutes_played, 0);
    entered := coalesce(previous.substitute_in_minute, m.substitute_in_minute);
    participation := NULL;
    IF m.is_starting_xi OR minutes > 0 OR entered IS NOT NULL THEN
      IF previous.id IS NOT NULL AND target.id IS NOT NULL THEN
        RAISE EXCEPTION 'El partido % contiene dos participaciones; requiere revisión', m.match_id;
      ELSIF previous.id IS NOT NULL THEN
        participation := previous.id;
        UPDATE public.participations SET player_id = p_player WHERE id = participation;
        UPDATE public.match_ratings SET player_id = p_player WHERE participation_id = participation;
        UPDATE public.fact_player_v90_match SET player_id = p_player WHERE participation_id = participation;
        UPDATE public.own_match_ratings SET player_id = p_player WHERE participation_id = participation;
      ELSIF target.id IS NOT NULL THEN
        participation := target.id;
      ELSE
        INSERT INTO public.participations (match_id, player_id, team_id, position_id, shirt_number,
          is_starting_xi, minutes_played, captain, substitute_in_minute, substitute_out_minute)
        VALUES (m.match_id, p_player, m.team_id, pos, coalesce(m.shirt_number, 0),
          m.is_starting_xi, minutes, m.captain, entered, m.substitute_out_minute)
        RETURNING id INTO participation;
      END IF;
      UPDATE public.participations SET team_id = m.team_id, position_id = pos,
        shirt_number = coalesce(m.shirt_number, shirt_number), is_starting_xi = m.is_starting_xi,
        minutes_played = minutes, captain = m.captain, substitute_in_minute = entered,
        substitute_out_minute = coalesce(m.substitute_out_minute, substitute_out_minute)
        WHERE id = participation;
      participation_count := participation_count + 1;
      s := m.source_statistics;
      IF s IS NOT NULL AND s <> 'null'::jsonb THEN
        UPDATE public.player_match_stats SET
          goals = public.value90_stat_count(s->'goalsScored'),
          shots = public.value90_stat_count(s->'shotsTotal'),
          shots_on_target = public.value90_stat_count(s->'shotsOnTarget'),
          dribbles = public.value90_stat_count(s->'dribblesTotal'),
          dribbles_completed = public.value90_stat_count(s->'dribblesSuccessful'),
          assists = public.value90_stat_count(s->'assists'),
          duels = public.value90_stat_count(s->'duelsTotal'),
          duels_won = public.value90_stat_count(s->'duelsWon'),
          recoveries = public.value90_stat_count(s->'interceptionsTotal'),
          saves = public.value90_stat_count(s->'goalsSaved'),
          tackles = public.value90_stat_count(s->'tacklesTotal'),
          passes = public.value90_stat_count(s->'passesTotal'),
          passes_completed = public.value90_stat_count(s->'passesSuccessful'),
          yellow_cards = public.value90_stat_count(s->'cardsYellow'),
          red_cards = public.value90_stat_count(s->'cardsRed')
          WHERE participation_id = participation;
        IF NOT FOUND THEN
          INSERT INTO public.player_match_stats (participation_id, goals, shots, shots_on_target,
            dribbles, dribbles_completed, assists, duels, duels_won, recoveries, saves,
            tackles, passes, passes_completed, yellow_cards, red_cards)
          VALUES (participation, public.value90_stat_count(s->'goalsScored'),
            public.value90_stat_count(s->'shotsTotal'), public.value90_stat_count(s->'shotsOnTarget'),
            public.value90_stat_count(s->'dribblesTotal'), public.value90_stat_count(s->'dribblesSuccessful'),
            public.value90_stat_count(s->'assists'), public.value90_stat_count(s->'duelsTotal'),
            public.value90_stat_count(s->'duelsWon'), public.value90_stat_count(s->'interceptionsTotal'),
            public.value90_stat_count(s->'goalsSaved'), public.value90_stat_count(s->'tacklesTotal'),
            public.value90_stat_count(s->'passesTotal'), public.value90_stat_count(s->'passesSuccessful'),
            public.value90_stat_count(s->'cardsYellow'), public.value90_stat_count(s->'cardsRed'));
        END IF;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.hist_player_teams WHERE player_id = p_player
        AND team_id = m.team_id AND season_id = m.season_id) THEN
        INSERT INTO public.hist_player_teams (player_id, team_id, season_id, position_id, shirt_number, active)
        VALUES (p_player, m.team_id, m.season_id, pos, coalesce(m.shirt_number, 0),
          p_decision <> 'updated_existing' OR (m.team_id = p_target_team AND m.season_id = p_target_season));
        roster_count := roster_count + 1;
      ELSIF p_decision <> 'updated_existing' THEN
        UPDATE public.hist_player_teams SET active = true WHERE player_id = p_player
          AND team_id = m.team_id AND season_id = m.season_id AND NOT active;
      END IF;
    ELSIF previous.id IS NOT NULL THEN
      RAISE EXCEPTION 'Existe una participación previa en el partido % sin minutos; requiere revisión', m.match_id;
    END IF;
  END LOOP;

  IF p_decision = 'updated_existing' THEN
    UPDATE public.hist_player_teams SET active = (team_id = p_target_team)
      WHERE player_id = p_player AND season_id = p_target_season;
    UPDATE public.hist_player_teams SET
      shirt_number = coalesce((SELECT shirt_number FROM public.external_player_mappings
        WHERE provider = p_provider AND external_player_key = p_key AND status = 'pending'
          AND team_id = p_target_team AND season_id = p_target_season AND shirt_number IS NOT NULL
        ORDER BY match_id DESC LIMIT 1), shirt_number),
      position_id = coalesce(p_position, position_id)
      WHERE player_id = p_player AND team_id = p_target_team AND season_id = p_target_season;
    IF NOT EXISTS (SELECT 1 FROM public.hist_player_teams WHERE player_id = p_player
      AND team_id = p_target_team AND season_id = p_target_season) THEN
      SELECT coalesce(p_position, position_id) INTO pos FROM public.external_player_mappings
        WHERE provider = p_provider AND external_player_key = p_key AND status = 'pending'
          AND team_id = p_target_team AND season_id = p_target_season LIMIT 1;
      INSERT INTO public.hist_player_teams (player_id, team_id, season_id, position_id, shirt_number, active)
        VALUES (p_player, p_target_team, p_target_season, pos, 0, true);
      roster_count := roster_count + 1;
    END IF;
  END IF;
  UPDATE public.hist_player_teams h SET active = false
    WHERE h.player_id = ANY(coalesce(old_ids, ARRAY[]::bigint[])) AND EXISTS (
      SELECT 1 FROM public.external_player_mappings x WHERE x.provider = p_provider
        AND x.external_player_key = p_key AND x.status = 'pending'
        AND x.team_id = h.team_id AND x.season_id = h.season_id)
    AND NOT EXISTS (SELECT 1 FROM public.participations p JOIN public.matches f ON f.id = p.match_id
      WHERE p.player_id = h.player_id AND p.team_id = h.team_id AND f.season_id = h.season_id)
    AND NOT EXISTS (SELECT 1 FROM public.external_player_mappings x WHERE x.player_id = h.player_id
      AND x.team_id = h.team_id AND x.season_id = h.season_id AND x.status = 'linked');
  UPDATE public.external_player_mappings SET player_id = p_player, status = 'linked',
    review_decision = CASE WHEN p_decision = 'updated_existing' THEN 'matched_existing' ELSE p_decision END,
    reviewed_at = stamp, updated_at = stamp, position_id = coalesce(p_position, position_id)
    WHERE provider = p_provider AND external_player_key = p_key AND status = 'pending';
  -- A manual correction can clear a conflict once all linked occurrences agree.
  INSERT INTO public.external_player_identities AS identity
    (provider, external_player_id, player_id, conflicted, updated_at)
  SELECT x.provider, x.external_player_id,
    CASE WHEN count(DISTINCT x.player_id) = 1 THEN min(x.player_id) END,
    count(DISTINCT x.player_id) > 1, stamp
  FROM public.external_player_mappings x
  WHERE x.provider = p_provider AND x.status = 'linked' AND x.player_id IS NOT NULL
    AND x.external_player_id IN (SELECT external_player_id FROM public.external_player_mappings
      WHERE provider = p_provider AND external_player_key = p_key AND external_player_id IS NOT NULL)
  GROUP BY x.provider, x.external_player_id
  ON CONFLICT (provider, external_player_id) DO UPDATE SET
    player_id = EXCLUDED.player_id, conflicted = EXCLUDED.conflicted, updated_at = EXCLUDED.updated_at;
  FOREACH old_id IN ARRAY coalesce(old_ids, ARRAY[]::bigint[]) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.external_player_mappings WHERE player_id = old_id)
      AND NOT EXISTS (SELECT 1 FROM public.participations WHERE player_id = old_id)
      AND NOT EXISTS (SELECT 1 FROM public.hist_player_teams WHERE player_id = old_id AND active)
      AND NOT EXISTS (SELECT 1 FROM public.player_market_values WHERE player_id = old_id)
      AND NOT EXISTS (SELECT 1 FROM public.player_market_value_history WHERE player_id = old_id)
    THEN UPDATE public.players SET active = false WHERE id = old_id; END IF;
  END LOOP;
  RETURN jsonb_build_object('linkedParticipations', participation_count, 'rosterTeams', roster_count);
END;
$$;
REVOKE ALL ON FUNCTION public.value90_stat_count(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.value90_stat_count(jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.value90_link_player_incident(text,text,bigint,bigint,text,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.value90_link_player_incident(text,text,bigint,bigint,text,bigint,bigint) TO authenticated, service_role;
COMMIT;
