"""Pre-lock weather context for historical game explanations."""

from scripts import weather_source_contract as weather
from scripts.archive_weather_forecast import binding_identity

FIELDS = ("temp_c", "wind_kph", "precip_mm")
INDOOR = {"closed", "dome", "indoor"}


def archive_by_game(archive):
    """Index valid archived forecast rows without modifying the archive."""
    index = {}
    for row in (archive or {}).get("observations") or []:
        if not isinstance(row, dict) or row.get("source") != "forecast":
            continue
        key, fetched = row.get("key"), weather.instant(row.get("fetched_utc"))
        if not isinstance(key, str) or fetched is None:
            continue
        if all(weather.number(row.get(field), field) for field in FIELDS):
            # The archive is append-only. The first record for a fetch is authoritative.
            index.setdefault(key, {}).setdefault(fetched, row)
    return index


def game_forecast(document, archived, season, game, lock):
    """Latest eligible context at the saved pick, never a model input."""
    if weather.display_roof(game) in INDOOR | {"retractable"}:
        return None
    key = weather.key_for(season, game)
    document = document or {}
    current = (document.get("games") or {}).get(key)
    if current is not None and document.get("version") is None and not game.get("venue"):
        # Historical review inputs predate the bound forecast contract.
        if isinstance(current, dict) and all(weather.number(current.get(field), field)
                                             for field in FIELDS):
            return {**current, "review_context": "legacy forecast; fetch timing unverified"}

    picked_at = weather.instant((lock or {}).get("locked_utc"))
    kickoff = weather.instant(game.get("kickoff_utc"))
    if picked_at is None or kickoff is None or picked_at >= kickoff:
        return None
    binding, _ = weather.target(season, game)
    if binding is None or binding["roof"] != "open":
        return None

    rows = archived.get(key) or {}
    identity = binding_identity(binding)
    latest = max((at for at, row in rows.items() if at <= picked_at
                  and ("binding" not in row or row["binding"] == identity)), default=None)
    if document.get("version") == weather.VERSION and weather.row_valid(current, "forecast", binding):
        fetched = weather.instant(current["fetched_utc"])
        if fetched <= picked_at and (latest is None or fetched >= latest):
            return {**current, "review_context": "venue- and kickoff-bound pre-lock forecast"}
    if latest is None:
        return None
    row = rows[latest]
    context = ("venue- and kickoff-bound archived pre-lock forecast" if "binding" in row else
               "archived pre-lock forecast matched by week and teams; original venue and kickoff unverified")
    return {**row, "review_context": context}


def reason_text(roof, forecast):
    if roof == "retractable":
        return "Retractable roof. Game-time position unverified. Outside forecast omitted."
    if forecast is not None:
        rain = forecast.get("precip_mm")
        precip = "unknown" if rain is None else "%s mm" % rain
        description = "roof %s; forecast %s C, wind %s kph, precip %s" % (
            roof, forecast["temp_c"], forecast["wind_kph"], precip)
        fetched = forecast.get("fetched_utc")
        stamp = "; fetched %s" % fetched if weather.instant(fetched) is not None else ""
        context = forecast.get("review_context", "forecast timing unverified")
        return "%s (%s%s; context only)" % (description, context, stamp)
    if roof in INDOOR:
        return "roof %s; outside forecast omitted" % roof
    return "roof %s; no eligible pre-lock forecast on file" % roof if roof else None
