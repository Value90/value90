"use client";

import { useEffect, useMemo, useState } from "react";
import HighlightlyTeamImport, { type ImportedHighlightlyTeam, type FootballEnrichment } from "@/components/teams/HighlightlyTeamImport";

import {
  addTeam,
  updateTeam,
  type Team,
} from "@/services/team.service";

import {
  getCountries,
  type Country,
} from "@/services/country.service";

import {
  getCompetitions,
  type Competition,
} from "@/services/competition.service";

import {
  getSeasons,
  type Season,
} from "@/services/season.service";

import {
  getTeamCompetitionsByTeamAndSeason,
  saveTeamCompetitions,
  deleteTeamCompetition,
} from "@/services/team-competition.service";

interface TeamFormProps {
  team?: Team;
  onCancel: () => void;
}

function normalizeTeamValue(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function footballCountryMatches(country: Country, name: string) {
  const aliases: Record<string, string> = { spain: "españa", england: "inglaterra", italy: "italia", germany: "alemania",
    france: "francia", portugal: "portugal", netherlands: "países bajos", scotland: "escocia", wales: "gales",
    "united states": "estados unidos", brazil: "brasil", belgium: "bélgica", switzerland: "suiza", turkey: "turquía" };
  const key = name.toLowerCase();
  const names = [name, aliases[key] ?? ""];
  if (/^[A-Z]{2}$/i.test(country.code ?? "")) {
    try { names.push(new Intl.DisplayNames(["en"], { type: "region" }).of(country.code.toUpperCase()) ?? ""); } catch { /* Non-ISO code. */ }
  }
  return names.some((candidate) => candidate && normalizeTeamValue(candidate) === normalizeTeamValue(country.name));
}

export default function TeamForm({
  team,
  onCancel,
}: TeamFormProps) {
  /*
   * ============================================================
   * ESTADO DEL FORMULARIO
   * ============================================================
   */

  const [name, setName] = useState(
    team?.name ?? ""
  );

  const [shortName, setShortName] = useState(
    team?.shortName ?? ""
  );

  const [countryId, setCountryId] = useState(
    team?.countryId ?? 0
  );

  /*
   * ============================================================
   * LIGA
   * ============================================================
   *
   * Un club puede pertenecer a una competición de tipo League.
   *
   * Las selecciones nacionales no pertenecen a una liga.
   *
   * Por eso utilizamos:
   *
   * number | null
   * ============================================================
   */

  const [competitionId, setCompetitionId] =
    useState<number | null>(
      team?.competitionId ?? null
    );

  /*
   * ============================================================
   * COMPETICIONES POR TEMPORADA
   * ============================================================
   *
   * Un equipo puede participar en varias competiciones durante
   * una misma temporada. Estas relaciones se guardan en:
   *
   * hist_team_competitions
   * ============================================================
   */

  const [seasonId, setSeasonId] =
    useState<number>(0);

  const [selectedCompetitionIds, setSelectedCompetitionIds] =
    useState<number[]>([]);

  const [loadingTeamCompetitions, setLoadingTeamCompetitions] =
    useState(false);

  const [confederation, setConfederation] =
    useState(
      team?.confederation ?? ""
    );

  const [city, setCity] = useState(
    team?.city ?? ""
  );

  const [stadium, setStadium] = useState(
    team?.stadium ?? ""
  );

  const [foundationYear, setFoundationYear] = useState(
    team?.foundationYear == null ? "" : String(team.foundationYear)
  );

  const [stadiumCapacity, setStadiumCapacity] = useState(
    team?.stadiumCapacity == null ? "" : String(team.stadiumCapacity)
  );

  const [type, setType] = useState<
    "Club" | "Selección"
  >(
    team?.type ?? "Club"
  );

  const [active, setActive] = useState(
    team?.active ?? true
  );

  /*
   * ============================================================
   * DATOS AUXILIARES
   * ============================================================
   */

  const [countries, setCountries] =
    useState<Country[]>([]);

  const [competitions, setCompetitions] =
    useState<Competition[]>([]);

  const [seasons, setSeasons] =
    useState<Season[]>([]);

  const [loadingData, setLoadingData] =
    useState(true);

  const [error, setError] = useState("");

  const [pendingCreatedTeam, setPendingCreatedTeam] =
    useState<Team | null>(null);

  const [saving, setSaving] =
    useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importedTeam, setImportedTeam] = useState<ImportedHighlightlyTeam | null>(null);

  function applyHighlightlyTeam(imported: ImportedHighlightlyTeam, replace: boolean, extra: FootballEnrichment | null) {
    if (replace || !name.trim()) setName(imported.name);
    if (!shortName.trim()) {
      const words = imported.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .split(/\s+/).filter((word) => !/^(fc|cf|sc|club)$/i.test(word));
      setShortName(extra?.team.code || (words.length > 1 ? words.map((word) => word[0]).join("") : (words[0] ?? imported.name).slice(0, 3)).slice(0, 4).toUpperCase());
    }
    if (replace && imported.type) {
      setType(imported.type === "national" ? "Selección" : "Club");
      if (imported.type === "national") setCompetitionId(null);
    }
    const league = competitions.find((competition) => competition.id === competitionId && competition.competitionType === "League");
    if (imported.type === "club" && league) {
      if (!countryId && league.countryId) setCountryId(league.countryId);
      if (!confederation && league.confederation) setConfederation(league.confederation);
    }
    if (extra) {
      const countryMatches = extra.team.country ? countries.filter((country) => footballCountryMatches(country, extra.team.country!)) : [];
      const matchedCountry = countryMatches.length === 1 ? countryMatches[0] : null;
      if (!countryId && matchedCountry) setCountryId(matchedCountry.id);
      if (!city.trim() && extra.team.city) setCity(extra.team.city);
      if (!stadium.trim() && extra.team.stadium) setStadium(extra.team.stadium);
      if (!foundationYear && extra.team.founded && extra.team.founded >= 1800 && extra.team.founded <= new Date().getFullYear()) setFoundationYear(String(extra.team.founded));
      if (!stadiumCapacity && extra.team.capacity != null && extra.team.capacity >= 0) setStadiumCapacity(extra.team.capacity.toLocaleString("es-ES"));
      if (!competitionId && imported.type === "club" && matchedCountry) {
        const domestic = extra.leagues.filter((item) => item.type === "League" && footballCountryMatches(matchedCountry, item.country));
        const matches = competitions.filter((item) => item.active && item.competitionType === "League" && item.countryId === matchedCountry.id
          && domestic.some((source) => [item.name, item.shortName].some((label) => normalizeTeamValue(label) === normalizeTeamValue(source.name))));
        if (matches.length === 1) {
          setCompetitionId(matches[0].id);
          setSelectedCompetitionIds((current) => [...new Set([...current, matches[0].id])]);
          if (!confederation && matches[0].confederation) setConfederation(matches[0].confederation);
        }
      }
    }
    setImportedTeam(imported);
    setImportOpen(false);
  }

  /*
   * ============================================================
   * CARGAR PAÍSES Y LIGAS
   * ============================================================
   */

  useEffect(() => {
    let mounted = true;

    async function loadData() {
      try {
        setLoadingData(true);
        setError("");

        const [
          countriesData,
          competitionsData,
          seasonsData,
        ] = await Promise.all([
          getCountries(),
          getCompetitions(),
          getSeasons(),
        ]);

        if (!mounted) {
          return;
        }

        setCountries(
          countriesData
        );

        setCompetitions(
          competitionsData
        );

        setSeasons(
          seasonsData
        );

        /*
         * Seleccionamos por defecto la temporada activa más
         * reciente. Esto permite gestionar las competiciones
         * del equipo nada más abrir el formulario.
         */

        const activeSeasons = seasonsData
          .filter((season) => season.active)
          .sort((a, b) =>
            b.name.localeCompare(a.name, "es", {
              numeric: true,
              sensitivity: "base",
            })
          );

        if (activeSeasons.length > 0) {
          setSeasonId(activeSeasons[0].id);
        }

        /*
         * Si estamos creando un equipo y todavía
         * no hay país seleccionado, seleccionamos
         * el primer país disponible.
         *
         * Los países se ordenarán posteriormente
         * alfabéticamente en availableCountries.
         */

        // The country is selected explicitly when creating a team.
      } catch (error) {
        console.error(
          "Error cargando datos del formulario:",
          error
        );

        if (!mounted) {
          return;
        }

        setError(
          "No se pudieron cargar los datos necesarios."
        );
      } finally {
        if (mounted) {
          setLoadingData(false);
        }
      }
    }

    loadData();

    return () => {
      mounted = false;
    };
  }, [team]);

  /*
   * ============================================================
   * TEMPORADAS DISPONIBLES
   * ============================================================
   */

  const availableSeasons =
    useMemo(() => {
      return seasons
        .filter((season) => season.active)
        .sort((a, b) =>
          b.name.localeCompare(a.name, "es", {
            numeric: true,
            sensitivity: "base",
          })
        );
    }, [seasons]);

  /*
   * ============================================================
   * CARGAR COMPETICIONES DEL EQUIPO PARA LA TEMPORADA
   * ============================================================
   */

  useEffect(() => {
    if (!team || !seasonId) {
      return;
    }

    let mounted = true;

    async function loadTeamCompetitions() {
      try {
        setLoadingTeamCompetitions(true);
        setError("");

        const relations =
          await getTeamCompetitionsByTeamAndSeason(
            team!.id,
            seasonId
          );

        if (!mounted) {
          return;
        }

        if (relations.length > 0) {
          setSelectedCompetitionIds(
            relations
              .filter((item) => item.active)
              .map((item) => item.competitionId)
          );
        } else if (team!.competitionId) {
          /*
           * Compatibilidad con equipos antiguos: si todavía no
           * existe una relación en hist_team_competitions, usamos
           * la competición principal guardada en teams.
           */

          setSelectedCompetitionIds([
            team!.competitionId,
          ]);
        } else {
          setSelectedCompetitionIds([]);
        }
      } catch (error) {
        console.error(
          "Error cargando competiciones del equipo:",
          error
        );

        if (mounted) {
          setSelectedCompetitionIds(
            team?.competitionId
              ? [team.competitionId]
              : []
          );
        }
      } finally {
        if (mounted) {
          setLoadingTeamCompetitions(false);
        }
      }
    }

    loadTeamCompetitions();

    return () => {
      mounted = false;
    };
  }, [team, seasonId]);

  useEffect(() => {
    if (!team) {
      setSelectedCompetitionIds(competitionId ? [competitionId] : []);
    }
  }, [team, competitionId]);

  /*
   * ============================================================
   * COMPETICIONES DE LA TEMPORADA
   * ============================================================
   *
   * Para clubes mostramos competiciones de clubes.
   * Para selecciones mostramos competiciones de selecciones.
   * ============================================================
   */

  const availableSeasonCompetitions =
    useMemo(() => {
      return competitions
        .filter((competition) => competition.active)
        .filter((competition) =>
          type === "Club"
            ? competition.competitionType !==
              "National Team"
            : competition.competitionType ===
              "National Team"
        )
        .sort((a, b) =>
          a.name.localeCompare(b.name, "es", {
            sensitivity: "base",
          })
        );
    }, [competitions, type]);

  const handleSeasonCompetitionToggle = (
    competitionIdToToggle: number
  ) => {
    setSelectedCompetitionIds((current) => {
      if (current.includes(competitionIdToToggle)) {
        return current.filter(
          (id) => id !== competitionIdToToggle
        );
      }

      return [
        ...current,
        competitionIdToToggle,
      ];
    });
  };

  /*
   * ============================================================
   * PAÍSES ORDENADOS ALFABÉTICAMENTE
   * ============================================================
   */

  const availableCountries =
    useMemo(() => {
      return [...countries].sort(
        (a, b) =>
          a.name.localeCompare(
            b.name,
            "es",
            {
              sensitivity: "base",
            }
          )
      );
    }, [countries]);

  /*
   * ============================================================
   * LIGAS DISPONIBLES
   * ============================================================
   *
   * Solo:
   *
   * - competitionType === "League"
   * - active === true
   *
   * Y ordenadas alfabéticamente.
   * ============================================================
   */

  const availableLeagues =
    useMemo(() => {
      return competitions
        .filter(
          (competition) =>
            competition.competitionType ===
              "League" &&
            competition.active
        )
        .sort(
          (a, b) =>
            a.name.localeCompare(
              b.name,
              "es",
              {
                sensitivity: "base",
              }
            )
        );
    }, [competitions]);

  /*
   * ============================================================
   * CAMBIO DE TIPO
   * ============================================================
   */

  const handleTypeChange = (
    value: "Club" | "Selección"
  ) => {
    setType(value);

    if (value === "Selección") {
      setCompetitionId(null);
      setSelectedCompetitionIds([]);
    }
  };

  /*
   * ============================================================
   * GUARDAR EQUIPO
   * ============================================================
   */

  const handleSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    setError("");

    /*
     * ==========================================================
     * NOMBRE
     * ==========================================================
     */

    if (!name.trim()) {
      setError(
        "El nombre del equipo es obligatorio."
      );

      return;
    }

    /*
     * ==========================================================
     * ABREVIATURA
     * ==========================================================
     */

    if (!shortName.trim()) {
      setError(
        "La abreviatura es obligatoria."
      );

      return;
    }

    /*
     * ==========================================================
     * PAÍS
     * ==========================================================
     */

    if (!countryId) {
      setError(
        "Debes seleccionar un país."
      );

      return;
    }

    const parsedFoundationYear = foundationYear ? Number(foundationYear) : null;
    const capacityDigits = stadiumCapacity.replace(/\D/g, "");
    const parsedStadiumCapacity = capacityDigits ? Number(capacityDigits) : null;
    const currentYear = new Date().getFullYear();
    if (parsedFoundationYear !== null && (!Number.isInteger(parsedFoundationYear) || parsedFoundationYear < 1800 || parsedFoundationYear > currentYear)) {
      setError(`El año de fundación debe estar entre 1800 y ${currentYear}.`);
      return;
    }
    if (parsedStadiumCapacity !== null && (!Number.isSafeInteger(parsedStadiumCapacity) || parsedStadiumCapacity < 0)) {
      setError("El aforo debe ser un número entero igual o superior a cero.");
      return;
    }

    /*
     * ==========================================================
     * LIGA
     * ==========================================================
     *
     * Solo es obligatoria para los clubes.
     * ==========================================================
     */

    if (
      type === "Club" &&
      !competitionId
    ) {
      setError(
        "Debes seleccionar una liga para el club."
      );

      return;
    }

    /*
     * ==========================================================
     * VALIDAR QUE LA COMPETICIÓN SEA UNA LIGA
     * ==========================================================
     */

    if (
      type === "Club" &&
      competitionId
    ) {
      const selectedLeague =
        availableLeagues.find(
          (competition) =>
            competition.id ===
            competitionId
        );

      if (!selectedLeague) {
        setError(
          "La competición seleccionada no es una liga válida."
        );

        return;
      }
    }

    /*
     * ==========================================================
     * TEMPORADA Y COMPETICIONES
     * ==========================================================
     */

    if (!seasonId) {
      setError(
        "Debes seleccionar una temporada."
      );

      return;
    }

    if (
      selectedCompetitionIds.length === 0
    ) {
      setError(
        type === "Club"
          ? "Debes seleccionar al menos una competición para el club."
          : "Debes seleccionar al menos una competición para la selección."
      );

      return;
    }

    /*
     * ==========================================================
     * CONFEDERACIÓN
     * ==========================================================
     */

    if (!confederation) {
      setError(
        "Debes seleccionar una confederación."
      );

      return;
    }

    /*
     * ==========================================================
     * GUARDAR
     * ==========================================================
     */

    setSaving(true);

    try {
      /*
       * ========================================================
       * VALOR FINAL DE LA LIGA
       * ========================================================
       *
       * Club       → competitionId
       * Selección  → null
       * ========================================================
       */

      const finalCompetitionId =
        type === "Club"
          ? competitionId
          : null;

      /*
       * ========================================================
       * CREAR
       * ========================================================
       *
       * displayOrder se genera automáticamente
       * dentro de addTeam().
       * ========================================================
       */

      let savedTeamId: number;
      const teamToUpdate = team ?? pendingCreatedTeam;

      if (!teamToUpdate) {
        const createdTeam = await addTeam({
          name: name.trim(),

          shortName:
            shortName.trim(),

          countryId,

          competitionId:
            finalCompetitionId,

          confederation,

          city: city.trim(),

          stadium:
            stadium.trim(),

          foundationYear: parsedFoundationYear,

          stadiumCapacity: parsedStadiumCapacity,

          type,

          active,
        });

        savedTeamId = createdTeam.id;
        setPendingCreatedTeam(createdTeam);
      } else {
        await updateTeam(
          teamToUpdate.id,
          {
            name: name.trim(),

            shortName:
              shortName.trim(),

            countryId,

            competitionId:
              finalCompetitionId,

            confederation,

            city: city.trim(),

            stadium:
              stadium.trim(),

            foundationYear: parsedFoundationYear,

            stadiumCapacity: parsedStadiumCapacity,

            type,

            active,

            displayOrder: teamToUpdate.displayOrder,
          }
        );

        savedTeamId = teamToUpdate.id;
      }

      /*
       * ========================================================
       * GUARDAR COMPETICIONES DE LA TEMPORADA
       * ========================================================
       */

      if (importedTeam) {
        const response = await fetch("/api/admin/sports/team-import", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId: savedTeamId, externalId: importedTeam.id }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "No se pudo guardar la vinculación con Highlightly.");
      }

      const existingRelations =
        await getTeamCompetitionsByTeamAndSeason(
          savedTeamId,
          seasonId
        );

      const selectedSet =
        new Set(selectedCompetitionIds);

      const relationsToDelete =
        existingRelations.filter(
          (relation) =>
            !selectedSet.has(
              relation.competitionId
            )
        );

      // Primero garantizamos las relaciones seleccionadas; si algo falla,
      // no se eliminan las relaciones anteriores del equipo.
      if (selectedCompetitionIds.length > 0) {
        await saveTeamCompetitions(
          selectedCompetitionIds.map(
            (selectedCompetitionId) => ({
              teamId: savedTeamId,
              competitionId:
                selectedCompetitionId,
              seasonId,
              active: true,
            })
          )
        );
      }

      await Promise.all(
        relationsToDelete.map((relation) =>
          deleteTeamCompetition(
            savedTeamId,
            relation.competitionId,
            seasonId
          )
        )
      );

      setPendingCreatedTeam(null);

      /*
       * ========================================================
       * CERRAR FORMULARIO
       * ========================================================
       */

      onCancel();
    } catch (error) {
      console.error(
        "Error guardando equipo:",
        error
      );

      if (
        error &&
        typeof error === "object" &&
        "message" in error
      ) {
        setError(
          String(
            (
              error as {
                message: unknown;
              }
            ).message
          )
        );
      } else {
        setError(
          "No se pudo guardar el equipo."
        );
      }
    } finally {
      setSaving(false);
    }
  };

  /*
   * ============================================================
   * RENDER
   * ============================================================
   */

  return (
    <div className="w-full min-w-0 rounded-xl border bg-white p-3 shadow sm:p-5 md:p-6">

      {/* ======================================================
          CABECERA
          ====================================================== */}

      <div className="mb-5 sm:mb-6">

        <div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-bold text-slate-800 sm:text-2xl">
          {team
            ? "Editar equipo"
            : "Nuevo equipo"}
        </h2><button type="button" onClick={() => setImportOpen((open) => !open)} className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100">{importOpen ? "Cerrar importación" : "Importar de Highlightly"}</button></div>

        <p className="mt-1 text-sm text-slate-500">
          {team
            ? "Modifica los datos del equipo."
            : "Introduce los datos del nuevo equipo."}
        </p>

      </div>

      {importOpen && <HighlightlyTeamImport teamId={team?.id ?? pendingCreatedTeam?.id} initialName={name}
        onApply={applyHighlightlyTeam} onClose={() => setImportOpen(false)} />}
      {importedTeam && <p className="mb-4 text-sm text-emerald-700" role="status">Highlightly: {importedTeam.name} (#{importedTeam.id}). La vinculación se guardará al guardar el equipo.</p>}

      {/* ======================================================
          ERROR
          ====================================================== */}

      {error && (
        <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 sm:mb-6 sm:p-4">
          {error}
        </div>
      )}

      {/* ======================================================
          FORMULARIO
          ====================================================== */}

      <form
        onSubmit={handleSubmit}
        className="min-w-0 space-y-5 sm:space-y-6"
      >

        {/* ====================================================
            NOMBRE
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            Nombre
          </label>

          <input
            type="text"
            value={name}
            onChange={(event) =>
              setName(
                event.target.value
              )
            }
            placeholder="Ej. Real Madrid"
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

        </div>

        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="min-w-0">
            <span className="mb-2 block text-sm font-medium text-slate-700">Año de fundación</span>
            <input type="number" inputMode="numeric" min="1800" max={new Date().getFullYear()} value={foundationYear} onChange={(event) => setFoundationYear(event.target.value)} placeholder="Ej. 1899" className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4" />
          </label>
          <label className="min-w-0">
            <span className="mb-2 block text-sm font-medium text-slate-700">Aforo del estadio</span>
            <input type="text" inputMode="numeric" value={stadiumCapacity} onChange={(event) => setStadiumCapacity(event.target.value.replace(/[^\d.,\s]/g, ""))} onBlur={() => { const digits = stadiumCapacity.replace(/\D/g, ""); if (digits) setStadiumCapacity(Number(digits).toLocaleString("es-ES")); }} placeholder="Ej. 60.000" className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4" />
            <span className="mt-1 block text-xs text-slate-500">Plazas máximas del estadio indicado. Puedes usar puntos como separadores de miles.</span>
          </label>
        </div>

        {/* ====================================================
            ABREVIATURA
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            Abreviatura
          </label>

          <input
            type="text"
            value={shortName}
            onChange={(event) =>
              setShortName(
                event.target.value
              )
            }
            placeholder="Ej. RMA"
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

        </div>

        {/* ====================================================
            PAÍS
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            País
          </label>

          <select
            value={countryId}
            onChange={(event) =>
              setCountryId(
                Number(
                  event.target.value
                )
              )
            }
            disabled={loadingData}
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:cursor-not-allowed disabled:bg-slate-100 sm:px-4"
          >

            <option value={0}>
              {loadingData
                ? "Cargando países..."
                : "Selecciona un país"}
            </option>

            {availableCountries.map(
              (country) => (
                <option
                  key={country.id}
                  value={country.id}
                >
                  {country.name}
                </option>
              )
            )}

          </select>

        </div>

        {/* ====================================================
            LIGA
            ==================================================== */}

        <div className="min-w-0">

          <label
            htmlFor="team-competition"
            className="mb-2 block text-sm font-medium text-slate-700"
          >
            Liga
          </label>

          <select
            id="team-competition"
            value={
              competitionId ?? ""
            }
            onChange={(event) =>
              setCompetitionId(
                event.target.value
                  ? Number(
                      event.target.value
                    )
                  : null
              )
            }
            disabled={
              loadingData ||
              type === "Selección"
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 sm:px-4"
          >

            <option value="">
              {type === "Selección"
                ? "No aplica para selecciones"
                : loadingData
                ? "Cargando ligas..."
                : availableLeagues.length ===
                  0
                ? "No hay ligas disponibles"
                : "Selecciona una liga"}
            </option>

            {availableLeagues.map(
              (competition) => (
                <option
                  key={competition.id}
                  value={competition.id}
                >
                  {competition.name}
                </option>
              )
            )}

          </select>

          {type === "Club" &&
            availableLeagues.length ===
              0 && (
              <p className="mt-2 text-xs text-amber-600">
                No hay ligas activas creadas.
              </p>
            )}

          {type === "Selección" && (
            <p className="mt-2 text-xs text-slate-500">
              Las selecciones nacionales no pertenecen a una liga.
            </p>
          )}

        </div>

        {/* ====================================================
            COMPETICIONES POR TEMPORADA
            ==================================================== */}

        <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">

          <div className="mb-4">

            <h3 className="text-sm font-semibold text-slate-800">
              Competiciones por temporada
            </h3>

            <p className="mt-1 text-xs leading-5 text-slate-500">
              Un equipo puede participar en varias competiciones durante una misma temporada.
            </p>

          </div>

          <div className="mb-4 min-w-0">

            <label className="mb-2 block text-sm font-medium text-slate-700">
              Temporada
            </label>

            <select
              value={seasonId}
              onChange={(event) =>
                setSeasonId(
                  Number(event.target.value)
                )
              }
              disabled={
                loadingData ||
                saving ||
                loadingTeamCompetitions
              }
              className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:cursor-not-allowed disabled:bg-slate-100 sm:px-4"
            >

              <option value={0}>
                {loadingData
                  ? "Cargando temporadas..."
                  : "Selecciona una temporada"}
              </option>

              {availableSeasons.map(
                (season) => (
                  <option
                    key={season.id}
                    value={season.id}
                  >
                    {season.name}
                  </option>
                )
              )}

            </select>

          </div>

          <div className="min-w-0">

            <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">

              <label className="text-sm font-medium text-slate-700">
                Competiciones
              </label>

              {loadingTeamCompetitions && (
                <span className="text-xs text-slate-500">
                  Cargando...
                </span>
              )}

            </div>

            {availableSeasonCompetitions.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-500">
                No hay competiciones activas disponibles.
              </p>
            ) : (
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                {availableSeasonCompetitions.map(
                  (competition) => {
                    const checked =
                      selectedCompetitionIds.includes(
                        competition.id
                      );

                    return (
                      <label
                        key={competition.id}
                        className={`flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border bg-white px-3 py-2.5 text-sm transition ${
                          checked
                            ? "border-slate-400 bg-slate-100"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >

                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            handleSeasonCompetitionToggle(
                              competition.id
                            )
                          }
                          disabled={
                            !seasonId ||
                            saving ||
                            loadingTeamCompetitions
                          }
                          className="mt-0.5 h-4 w-4 shrink-0"
                        />

                        <span className="min-w-0 break-words text-slate-700">
                          {competition.name}
                        </span>

                      </label>
                    );
                  }
                )}
              </div>
            )}

          </div>

        </div>

        {/* ====================================================
            CONFEDERACIÓN
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            Confederación
          </label>

          <select
            value={confederation}
            onChange={(event) =>
              setConfederation(
                event.target.value
              )
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          >

            <option value="">
              Selecciona una confederación
            </option>

            <option value="UEFA">
              UEFA
            </option>

            <option value="CONMEBOL">
              CONMEBOL
            </option>

            <option value="CONCACAF">
              CONCACAF
            </option>

            <option value="CAF">
              CAF
            </option>

            <option value="AFC">
              AFC
            </option>

            <option value="OFC">
              OFC
            </option>

          </select>

        </div>

        {/* ====================================================
            CIUDAD
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            Ciudad
          </label>

          <input
            type="text"
            value={city}
            onChange={(event) =>
              setCity(
                event.target.value
              )
            }
            placeholder="Ej. Madrid"
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

        </div>

        {/* ====================================================
            ESTADIO
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            Estadio
          </label>

          <input
            type="text"
            value={stadium}
            onChange={(event) =>
              setStadium(
                event.target.value
              )
            }
            placeholder="Ej. Santiago Bernabéu"
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

        </div>

        {/* ====================================================
            TIPO
            ==================================================== */}

        <div className="min-w-0">

          <label className="mb-2 block text-sm font-medium text-slate-700">
            Tipo
          </label>

          <select
            value={type}
            onChange={(event) =>
              handleTypeChange(
                event.target.value as
                  | "Club"
                  | "Selección"
              )
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          >

            <option value="Club">
              Club
            </option>

            <option value="Selección">
              Selección
            </option>

          </select>

        </div>

        {/* ====================================================
            ACTIVO
            ==================================================== */}

        <div className="flex items-center gap-3">

          <input
            id="team-active"
            type="checkbox"
            checked={active}
            onChange={(event) =>
              setActive(
                event.target.checked
              )
            }
            className="h-4 w-4 shrink-0"
          />

          <label
            htmlFor="team-active"
            className="text-sm font-medium text-slate-700"
          >
            Equipo activo
          </label>

        </div>

        {/* ====================================================
            BOTONES
            ==================================================== */}

        <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:justify-end sm:pt-6">

          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="w-full rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            Cancelar
          </button>

          <button
            type="submit"
            disabled={
              saving ||
              loadingData ||
              loadingTeamCompetitions
            }
            className="w-full rounded-lg bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {saving
              ? "Guardando..."
              : team
              ? "Guardar cambios"
              : "Crear equipo"}
          </button>

        </div>

      </form>
    </div>
  );
}
