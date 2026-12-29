"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  addPlayer,
  updatePlayer,
  type Player,
} from "@/services/player.service";

import {
  getCountries,
} from "@/services/country.service";

interface PlayerFormProps {
  player?: Player;
  initialValues?: Partial<Omit<Player, "id">>;
  onCancel: () => void;
  onSaved: (savedPlayer?: Player) => void;
}

function suggestShortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return "";
  return `${parts[0][0].toLocaleUpperCase("es")}. ${parts[parts.length - 1]}`;
}

export default function PlayerForm({
  player,
  initialValues,
  onCancel,
  onSaved,
}: PlayerFormProps) {
  /*
   * ============================================================
   * DATOS DEL FORMULARIO
   * ============================================================
   */

  const [countries, setCountries] =
    useState<
      Awaited<
        ReturnType<typeof getCountries>
      >
    >([]);

  /*
   * ============================================================
   * ESTADO DEL FORMULARIO
   * ============================================================
   */

  const [name, setName] =
    useState(
      player?.name ?? initialValues?.name ?? ""
    );

  const [shortName, setShortName] =
    useState(
      player?.shortName ?? initialValues?.shortName ?? suggestShortName(initialValues?.name ?? "")
    );

  const [shortNameManuallyEdited, setShortNameManuallyEdited] =
    useState(Boolean(player?.shortName));

  const [countryId, setCountryId] =
    useState(
      player?.countryId?.toString() ?? initialValues?.countryId?.toString() ?? ""
    );

  const [birthDate, setBirthDate] =
    useState(
      player?.birthDate ?? initialValues?.birthDate ?? ""
    );

  const [active, setActive] =
    useState(
      player?.active ?? initialValues?.active ?? true
    );

  const [error, setError] =
    useState("");

  const [loading, setLoading] =
    useState(true);

  const [saving, setSaving] =
    useState(false);

  const edited = useRef({ name: false, shortName: false, country: false, birthDate: false });
  useEffect(() => {
    if (player || !initialValues) return;
    if (!edited.current.name && initialValues.name) setName(initialValues.name);
    if (!edited.current.name && !edited.current.shortName) {
      setShortName(initialValues.shortName || suggestShortName(initialValues.name ?? ""));
    }
    if (!edited.current.country && initialValues.countryId != null) setCountryId(String(initialValues.countryId));
    if (!edited.current.birthDate && initialValues.birthDate) setBirthDate(initialValues.birthDate);
  }, [player, initialValues]);

  /*
   * ============================================================
   * CARGAR DATOS
   * ============================================================
   */

  useEffect(() => {
    let mounted = true;

    async function loadData() {
      try {
        setLoading(true);
        setError("");

        const countriesData =
          await getCountries();

        if (!mounted) {
          return;
        }

        setCountries(
          countriesData
        );
      } catch (error) {
        console.error(
          "Error cargando datos del formulario:",
          error
        );

        if (mounted) {
          setError(
            "No se pudieron cargar los datos necesarios."
          );
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    loadData();

    return () => {
      mounted = false;
    };
  }, []);

  /*
   * ============================================================
   * PAÍSES ORDENADOS ALFABÉTICAMENTE
   * ============================================================
   */

  const sortedCountries =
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
   * GUARDAR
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
        "El nombre del jugador es obligatorio."
      );

      return;
    }

    /*
     * ==========================================================
     * NOMBRE CORTO
     * ==========================================================
     */

    if (!shortName.trim()) {
      setError(
        "El nombre corto es obligatorio."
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

    /*
     * ==========================================================
     * FECHA DE NACIMIENTO
     * ==========================================================
     */

    if (!birthDate) {
      setError(
        "Debes introducir la fecha de nacimiento."
      );

      return;
    }

    /*
     * ==========================================================
     * DATOS DEL JUGADOR
     * ==========================================================
     *
     * IMPORTANTE:
     *
     * Ya NO guardamos:
     *
     * - teamId
     * - shirtNumber
     * - positionId
     *
     * Estos datos pertenecen al historial
     * hist_player_team.
     * ==========================================================
     */

    const playerData: Omit<
      Player,
      "id"
    > = {
      name:
        name.trim(),

      shortName:
        shortName.trim(),

      countryId:
        Number(countryId),

      birthDate,

      active,
    };

    /*
     * ==========================================================
     * GUARDAR EN SUPABASE
     * ==========================================================
     */

    setSaving(true);

    try {
      let savedPlayer: Player | undefined;
      if (player) {
        savedPlayer = await updatePlayer(
          player.id,
          playerData
        );
      } else {
        savedPlayer = await addPlayer(
          playerData
        );
      }

      onSaved(savedPlayer);
    } catch (error) {
      console.error(
        "Error guardando jugador:",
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
          "No se pudo guardar el jugador."
        );
      }
    } finally {
      setSaving(false);
    }
  };

  /*
   * ============================================================
   * CARGANDO
   * ============================================================
   */

  if (loading) {
    return (
      <div className="w-full min-w-0 rounded-xl border bg-white p-3 shadow sm:p-5 md:p-6">

        <h2 className="text-xl font-bold text-slate-800 sm:text-2xl">
          {player
            ? "Editar jugador"
            : "Nuevo jugador"}
        </h2>

        <p className="mt-4 text-sm text-slate-500">
          Cargando datos...
        </p>

      </div>
    );
  }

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

      <div className="mb-6">

        <h2 className="text-xl font-bold text-slate-800 sm:text-2xl">
          {player
            ? "Editar jugador"
            : "Nuevo jugador"}
        </h2>

        <p className="mt-1 text-sm text-slate-500">
          {player
            ? "Modifica los datos del jugador."
            : "Introduce los datos del nuevo jugador."}
        </p>

      </div>

      {/* ======================================================
          ERROR
          ====================================================== */}

      {error && (
        <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 sm:mb-6 sm:p-4">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-5 sm:space-y-6"
      >

        {/* ==================================================
            NOMBRE
            ================================================== */}

        <div>

          <label
            htmlFor="player-name"
            className="mb-2 block text-sm font-medium text-slate-700"
          >
            Nombre
          </label>

          <input
            id="player-name"
            type="text"
            value={name}
            onChange={(event) =>
              {
                const value = event.target.value;
                edited.current.name = true;
                setName(value);
                if (!player && !shortNameManuallyEdited) {
                  setShortName(suggestShortName(value));
                }
              }
            }
            placeholder="Ej. Lamine Yamal"
            className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

        </div>

        {/* ==================================================
            NOMBRE CORTO
            ================================================== */}

        <div>

          <label
            htmlFor="player-short-name"
            className="mb-2 block text-sm font-medium text-slate-700"
          >
            Nombre corto
          </label>

          <input
            id="player-short-name"
            type="text"
            value={shortName}
            onChange={(event) =>
              {
                setShortNameManuallyEdited(true);
                edited.current.shortName = true;
                setShortName(event.target.value);
              }
            }
            placeholder="Ej. L. Yamal"
            className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

          {!player && !shortNameManuallyEdited && (
            <p className="mt-1 text-xs text-slate-500">
              Sugerido a partir del nombre; puedes modificarlo.
            </p>
          )}

        </div>

        {/* ==================================================
            PAÍS
            ================================================== */}

        <div>

          <label
            htmlFor="player-country"
            className="mb-2 block text-sm font-medium text-slate-700"
          >
            País
          </label>

          <select
            id="player-country"
            value={countryId}
            onChange={(event) => { edited.current.country = true; setCountryId(event.target.value); }}
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:cursor-not-allowed disabled:bg-slate-100 sm:px-4"
          >

            <option value="">
              Selecciona un país
            </option>

            {sortedCountries.map(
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

        {/* ==================================================
            FECHA DE NACIMIENTO
            ================================================== */}

        <div>

          <label
            htmlFor="player-birth-date"
            className="mb-2 block text-sm font-medium text-slate-700"
          >
            Fecha de nacimiento
          </label>

          <input
            id="player-birth-date"
            type="date"
            value={birthDate}
            onChange={(event) => { edited.current.birthDate = true; setBirthDate(event.target.value); }}
            className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 sm:px-4"
          />

        </div>

        {/* ==================================================
            ACTIVO
            ================================================== */}

        <div className="flex items-center gap-3">

          <input
            id="player-active"
            type="checkbox"
            checked={active}
            onChange={(event) =>
              setActive(
                event.target.checked
              )
            }
            className="h-4 w-4"
          />

          <label
            htmlFor="player-active"
            className="text-sm font-medium text-slate-700"
          >
            Jugador activo
          </label>

        </div>

        {/* ==================================================
            BOTONES
            ================================================== */}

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
              countries.length === 0
            }
            className="w-full rounded-lg bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {saving
              ? "Guardando..."
              : player
              ? "Guardar cambios"
              : "Crear jugador"}
          </button>

        </div>

      </form>
    </div>
  );
}
