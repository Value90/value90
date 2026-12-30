"use client";

import { useEffect, useMemo, useState } from "react";

import DataTable from "@/components/shared/tables/DataTable";

import {
  getTeams,
  type Team,
} from "@/services/team.service";

import {
  getCountries,
  type Country,
} from "@/services/country.service";

import type { ColumnDef } from "@tanstack/react-table";
import { getCompetitions, type Competition } from "@/services/competition.service";
import { getTeamCompetitions, type TeamCompetition } from "@/services/team-competition.service";

interface TeamsTableProps {
  onEdit: (team: Team) => void;
  onDelete: (team: Team) => void;
}

export default function TeamsTable({
  onEdit,
  onDelete,
}: TeamsTableProps) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [relations, setRelations] = useState<TeamCompetition[]>([]);
  const [competitionFilter, setCompetitionFilter] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  /*
   * ============================================================
   * CARGAR EQUIPOS Y PAÍSES DESDE SUPABASE
   * ============================================================
   */

  useEffect(() => {
    async function loadData() {
      try {
        setLoading(true);
        setError("");

        const [teamsData, countriesData, competitionData, relationData] =
          await Promise.all([
            getTeams(),
            getCountries(),
            getCompetitions(),
            getTeamCompetitions(),
          ]);

        setTeams(teamsData);
        setCountries(countriesData);
        setCompetitions(competitionData);
        setRelations(relationData);
      } catch (error) {
        console.error(
          "Error cargando equipos y países:",
          error
        );

        setError(
          "No se pudieron cargar los equipos."
        );
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, []);

  /*
   * ============================================================
   * OBTENER NOMBRE DEL PAÍS
   * ============================================================
   */

  const getCountryName = (countryId: number) => {
    const country = countries.find(
      (country) => country.id === countryId
    );

    return country?.name ?? "Sin país";
  };

  /*
   * ============================================================
   * ORDEN ALFABÉTICO INICIAL
   * ============================================================
   */

  const teamsByCompetition = useMemo(() => {
    const byCompetition = new Map<number, Set<number>>();
    const add = (competitionId: number, teamId: number) => {
      if (!byCompetition.has(competitionId)) byCompetition.set(competitionId, new Set());
      byCompetition.get(competitionId)!.add(teamId);
    };
    for (const team of teams) if (team.competitionId != null) add(team.competitionId, team.id);
    // Include recorded participation across seasons, including historical clubs.
    for (const relation of relations) add(relation.competitionId, relation.teamId);
    return byCompetition;
  }, [teams, relations]);
  const sortedTeams = useMemo(() => teams
    .filter((team) => !competitionFilter || teamsByCompetition.get(Number(competitionFilter))?.has(team.id))
    .sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base", numeric: true }) || a.id - b.id),
  [teams, competitionFilter, teamsByCompetition]);
  const filterOptions = useMemo(() => competitions
    .filter((competition) => teamsByCompetition.has(competition.id))
    .sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" })),
  [competitions, teamsByCompetition]);

  /*
   * ============================================================
   * COLUMNAS
   * ============================================================
   */

  const columns: ColumnDef<Team, unknown>[] = [
    {
      accessorKey: "name",
      header: "Equipo",
    },

    {
      accessorKey: "shortName",
      header: "Abreviatura",
    },

    {
      accessorKey: "countryId",
      header: "País",
      cell: ({ getValue }) =>
        getCountryName(getValue<number>()),
    },

    {
      accessorKey: "city",
      header: "Ciudad",
    },

    {
      accessorKey: "stadium",
      header: "Estadio",
    },

    { accessorKey: "foundationYear", header: "Fundación", cell: ({ getValue }) => getValue<number | null>() ?? "—" },

    { accessorKey: "stadiumCapacity", header: "Aforo", cell: ({ getValue }) => { const value = getValue<number | null>(); return value == null ? "—" : value.toLocaleString("es-ES"); } },

    {
      accessorKey: "type",
      header: "Tipo",
    },

    {
      id: "actions",
      header: "Acciones",

      cell: ({ row }) => {
        const team = row.original;

        return (
          <div className="flex gap-1.5 sm:gap-2">

            <button
              type="button"
              onClick={() => onEdit(team)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 sm:px-3 sm:text-sm"
            >
              Editar
            </button>

            <button
              type="button"
              onClick={() => onDelete(team)}
              className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 sm:px-3 sm:text-sm"
            >
              Eliminar
            </button>

          </div>
        );
      },
    },
  ];

  /*
   * ============================================================
   * ESTADOS
   * ============================================================
   */

  if (loading) {
    return (
      <div className="w-full min-w-0 rounded-xl border bg-white p-4 text-sm text-slate-500 sm:p-6">
        Cargando equipos...
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full min-w-0 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:p-6">
        {error}
      </div>
    );
  }

  /*
   * ============================================================
   * TABLA
   * ============================================================
   */

  return (
    <div
      className="
        w-full
        min-w-0
        overflow-hidden
        [&_table]:min-w-[850px]
        [&_th]:whitespace-nowrap
        [&_td]:whitespace-nowrap
        [&_th]:px-3
        [&_td]:px-3
        sm:[&_th]:px-4
        sm:[&_td]:px-4
      "
    >
      <DataTable
        data={sortedTeams}
        columns={columns}
        toolbarAdjacent
        toolbarActions={<label className="flex w-full items-center gap-2 text-sm text-slate-700">
          <span className="whitespace-nowrap">Competición</span>
          <select value={competitionFilter} onChange={(event) => setCompetitionFilter(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 md:min-w-56">
            <option value="">Todas las competiciones</option>
            {filterOptions.map((competition) => <option key={competition.id} value={competition.id}>{competition.name}</option>)}
          </select>
        </label>}
      />
    </div>
  );
}
