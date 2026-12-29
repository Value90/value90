-- Store the logo URL returned for the explicitly selected Highlightly team.
ALTER TABLE public.teams ADD COLUMN IF NOT EXISTS highlightly_logo_url text;
