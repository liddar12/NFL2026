import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { kickoffPending, renderGameCard } from '../../app/render.js';
import { openGames } from '../../app/bet-types.js';
import { upcomingLegs } from '../../app/views/myparlays.js';

const now = Date.parse('2026-12-21T15:00:00Z');
const slot = {
  game_id: '1', week: 17, away: 'DEN', home: 'NE', probs: { home: 0.55, away: 0.45 },
  kickoff_utc: '2027-01-03T05:00Z', status: 'STATUS_SCHEDULED',
};

test('legacy flex placeholders never display midnight and confirmed starts resume normally', () => {
  assert.equal(kickoffPending(slot), true);
  assert.deepEqual(openGames([slot], now), []);
  assert.deepEqual(upcomingLegs([{ game_id: '1' }], [slot], now), []);
  assert.match(renderGameCard(slot, now), /KICKOFF TBD/);
  const confirmed = { ...slot, game_id: '2', kickoff_utc: '2027-01-03T18:00Z' };
  assert.match(renderGameCard(confirmed, now), /SUN · 1:00 PM ET/);
  assert.equal(kickoffPending({ ...slot, status: 'STATUS_FINAL' }), false);
  const pending = { ...slot, kickoff_tbd: true, kickoff_utc: confirmed.kickoff_utc };
  assert.match(renderGameCard(pending, now), /KICKOFF TBD/);
  const games = [pending, confirmed];
  assert.deepEqual(openGames(games, now), [confirmed]);
  const legs = games.map(({ game_id }) => ({ game_id }));
  assert.deepEqual(upcomingLegs(legs, games, now), [legs[1]]);
});

test('unconfirmed schedule cannot authorize a game lock, parlay, weather row, inactive poll or receipt', () => {
  execFileSync('python3', ['-c', `
from datetime import datetime, timezone
from unittest.mock import patch
from scripts.scrape import espn
from scripts.harness import snapshot
from scripts import (build_predictions as bp, build_atd_cards as atd, build_my_cards as my, validate_data as vd,
                     weather_source_contract as weather, learning_journal as journal)
from scripts.models import my_cards, parlay_builder as builder
now = datetime(2026, 12, 21, 15, tzinfo=timezone.utc)
stamp = "2026-12-21T15:00:00Z"

def event(i, valid, detail):
    return {"id": i, "date": "2027-01-03T05:00Z" if i != "3" else "2027-01-03T18:00Z",
            "status": {"type": {"name":"STATUS_SCHEDULED","shortDetail":detail}},
            "competitions": [{"timeValid":valid,"competitors":[
                {"homeAway":"home","team":{"abbreviation":"NE"}},
                {"homeAway":"away","team":{"abbreviation":"DEN"}}]}]}
with patch.object(espn, "_get_json", return_value={"events": [
        event("1", False, ""), event("2", True, "TBD"), event("3", True, "1 PM")]}):
    games = espn.fetch_schedule(2026, week=17)
assert [g.get("kickoff_tbd", False) for g in games] == [True, True, False]
for g in games:
    g.update(week=17, model="elo_prior", estimate=True, probs={"home":0.55, "away":0.45})
rows = bp.week_game_rows(games, 17)
assert [r.get("kickoff_tbd", False) for r in rows] == [True, True, False]
assert rows[0]["kickoff_utc"] == "2027-01-03T05:00Z"
locked, skipped = snapshot.append_game_locks([], games, stamp)
assert skipped == ["1","2"] and [r["event_id"] for r in locked] == ["3"]
assert weather.target(2026, games[0]) == (None, "weather_kickoff_unconfirmed")
assert atd.upcoming_games({"games":games}, now) == {"3"}
assert bp.games_in_inactive_window(games, datetime(2027,1,3,17,tzinfo=timezone.utc)) == games[2:]
assert my.kickoff_index(games)["1"] is None
legs = [{"game_id":g["game_id"]} for g in games]
assert my_cards.upcoming_legs(legs, games, stamp) == legs[2:]
doc = builder.build_parlays_document(rows[:2], 2026, 17, stamp)
assert doc["parlays"] == [] and doc["candidate_coverage"]["week_shortfall"]["slate_games"] == 0
assert builder.build_parlays(rows) == builder.build_parlays(rows[2:])
for wrong_doc, wrong_pool in [
    ({"parlays":[{"game_id":"1"}]}, {}),
    ({"parlays":[{"legs":[{"market":"moneyline","selection":"DEN ML"}]}]}, {}),
    *[({}, {key:[{"game_id":"1"}]}) for key in ("players", "game_legs", "atd_legs")]]:
    try:
        vd.check_pending_kickoffs({"games":rows[:2]}, wrong_doc, wrong_pool)
        raise AssertionError("unconfirmed kickoff admitted")
    except vd.ValidationError:
        pass
vd.check_pending_kickoffs({"games":rows[:2]}, {"parlays":[]}, {"players":[{"game_id":"9", "team":"KC"}]})
with patch.object(journal.lr, "receipt_problem", return_value=None):
    rec = {"source_timestamps":{"test":stamp}, "publication_status":journal.PUBLICATION_STATUS,
           "forecast_created_utc":stamp}
    pool = {"season":2026, "week":17, "generated_utc":stamp}
    assert journal._candidate_problem({}, rec, pool, games[0], False, now) == "kickoff_unconfirmed"
`], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });
});
