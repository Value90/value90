# Estadísticas de Highlightly en Value90

Las claves proceden de `box-score/{matchId}`, en `players[].statistics`.
Se guardan como recuentos por jugador y partido en `player_match_stats`.
La relación es `participation_id`. La respuesta original también se conserva
en `external_player_mappings.source_statistics` durante la vinculación.

| Highlightly | Columna de Value90 | Significado |
| --- | --- | --- |
| goalsScored | goals | Goles |
| assists | assists | Asistencias |
| shotsTotal | shots | Tiros totales |
| shotsOnTarget | shots_on_target | Tiros a puerta |
| dribblesTotal | dribbles | Regates intentados |
| dribblesSuccessful | dribbles_completed | Regates completados |
| duelsTotal | duels | Duelos totales |
| duelsWon | duels_won | Duelos ganados |
| interceptionsTotal | recoveries | Intercepciones, usadas como aproximación de recuperaciones |
| goalsSaved | saves | Paradas del portero |
| tacklesTotal | tackles | Entradas |
| passesTotal | passes | Pases totales |
| passesSuccessful | passes_completed | Pases completados |
| cardsYellow | yellow_cards | Tarjetas amarillas |
| cardsRed | red_cards | Tarjetas rojas |

`minutesPlayed` se guarda en `participations.minutes_played`.
Los porcentajes del proveedor no se guardan en estas columnas. Por ejemplo,
`passesSuccessful` es un número de pases, no el porcentaje `passesAccuracy`.
Si Highlightly omite una estadística, una reimportación conserva el valor
existente. En una participación nueva, las columnas omitidas tienen el valor
predeterminado de la base de datos, cero.

La cola V90 revisa participaciones con minutos en competiciones activas.
Reintenta los partidos incompletos con esperas crecientes de hasta 24 horas.
Una falta persistente de datos o de configuración seguirá pendiente hasta
que se corrija su causa.
