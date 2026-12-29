-- One durable identity per provider ID. Match occurrences remain in
-- external_player_mappings so that lineups and statistics are preserved.
BEGIN;

CREATE INDEX IF NOT EXISTS external_player_pending_identity_idx
  ON public.external_player_mappings (provider, external_player_key, match_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS external_player_linked_id_idx
  ON public.external_player_mappings (provider, external_player_id, player_id)
  WHERE status = 'linked' AND external_player_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS external_player_match_idx
  ON public.external_player_mappings (match_id, provider);

CREATE TABLE IF NOT EXISTS public.external_player_identities (
  provider text NOT NULL,
  external_player_id bigint NOT NULL,
  player_id bigint REFERENCES public.players(id) ON DELETE SET NULL,
  conflicted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, external_player_id)
);
ALTER TABLE public.external_player_identities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS external_player_identities_admin ON public.external_player_identities;
CREATE POLICY external_player_identities_admin ON public.external_player_identities
  FOR ALL TO authenticated
  USING (lower(coalesce(auth.jwt() ->> 'email', '')) = 'pastues@icloud.com')
  WITH CHECK (lower(coalesce(auth.jwt() ->> 'email', '')) = 'pastues@icloud.com');
GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_player_identities TO authenticated, service_role;

-- Existing contradictory links are quarantined for review.
INSERT INTO public.external_player_identities (provider, external_player_id, player_id, conflicted)
SELECT provider, external_player_id,
  CASE WHEN count(DISTINCT player_id) = 1 THEN min(player_id) END,
  count(DISTINCT player_id) > 1
FROM public.external_player_mappings
WHERE status = 'linked' AND external_player_id IS NOT NULL AND player_id IS NOT NULL
GROUP BY provider, external_player_id
ON CONFLICT (provider, external_player_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.value90_remember_player_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status = 'linked' AND NEW.external_player_id IS NOT NULL AND NEW.player_id IS NOT NULL THEN
    INSERT INTO public.external_player_identities AS identity
      (provider, external_player_id, player_id, conflicted)
    VALUES (NEW.provider, NEW.external_player_id, NEW.player_id, false)
    ON CONFLICT (provider, external_player_id) DO UPDATE SET
      player_id = CASE WHEN identity.conflicted OR identity.player_id IS DISTINCT FROM EXCLUDED.player_id
        THEN NULL ELSE identity.player_id END,
      conflicted = identity.conflicted OR identity.player_id IS DISTINCT FROM EXCLUDED.player_id,
      updated_at = now()
    WHERE NOT identity.conflicted AND identity.player_id IS DISTINCT FROM EXCLUDED.player_id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS remember_external_player_identity ON public.external_player_mappings;
CREATE TRIGGER remember_external_player_identity
  AFTER INSERT OR UPDATE OF player_id, status, external_player_id ON public.external_player_mappings
  FOR EACH ROW EXECUTE FUNCTION public.value90_remember_player_identity();

CREATE OR REPLACE FUNCTION public.value90_pending_player_keys(p_offset integer, p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  WITH identities AS (
    SELECT provider, external_player_key, max(created_at) AS created_at
    FROM public.external_player_mappings WHERE status = 'pending'
    GROUP BY provider, external_player_key
  ), page AS (
    SELECT * FROM identities
    ORDER BY created_at DESC, provider, external_player_key
    OFFSET greatest(0, p_offset) LIMIT least(100, greatest(1, p_limit))
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM identities),
    'keys', coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at DESC, provider, external_player_key) FROM page), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.value90_pending_player_keys(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.value90_pending_player_keys(integer, integer) TO authenticated, service_role;
COMMIT;
