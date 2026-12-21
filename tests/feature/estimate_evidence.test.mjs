import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (code) => execFileSync('python3', ['-c', code], { cwd: root, encoding: 'utf8' });

test('the player lock preserves the original team and compares actual instants at a minute-only kickoff', () => {
  const data = JSON.parse(run(`
import json
from scripts import build_estimate_ledger as bl
kick = {1: "2026-09-10T00:15Z"}
def add(ledger, stamp, club):
    p, w = bl._fixture(stamp)
    p["players"][0]["team"] = club
    return bl.append(ledger, p, w, kick, {}, 2026, stamp)
prior = add(None, "2026-09-10T00:14:59Z", "LV")
on_time = add(prior, "2026-09-10T00:15:00Z","MIN")
late = add(None, "2026-09-10T00:15:13Z","LV")
next_day = add(late, "2026-09-11T00:00:00Z","MIN")
print(json.dumps([x["players"]["espn-1"]["locked"] for x in (on_time, next_day)]))`));
  assert.equal(data[0]['1'].team, 'LV');
  assert.equal(data[0]['1'].as_of_utc, '2026-09-10T00:14:59Z');
  assert.deepEqual(data[1], {});
});

test('season stats need stable identity and a unique final fixture, including transfers and byes', () => {
  run(`
from scripts.estimate_facts import resolve_events
from scripts.player_outcomes import context
from scripts.resolve_estimates import _fixture_ledger
games = [dict(week=1, game_id="a", home="LV", away="SF", kickoff_utc="2026-09-12T12:00Z"),
         dict(week=1, game_id="b", home="MIN", away="DET", kickoff_utc="2026-09-12T12:00Z")]
ledger = _fixture_ledger()
p = ledger["players"]["espn-1"]
ledger["players"] = {"espn-1": p}
p["team"] = "MIN"
ids = {"espn":{"espn-1":{"00-01"}}, "pfr":{"abc":{"00-01"}}}
ctx = context(games, {"a":1, "b":1}, 2026, ids)
stat = dict(week=1, season=2026, season_type="REG", position="RB", team="LV",
            opponent_team="SF", game_id="2026_01_SF_LV", player_display_name="Renamed Back",
            player_id="00-01", fantasy_points_ppr=12.75)
original = dict(team="LV",position="RB",name="A.J. Back")
def grade(rows, history=original, snaps=None):
    return resolve_events(ledger, rows, ctx, {("espn-1",1):history}, snaps, {"games":games}, weeks={1})
result = grade([stat])[0]
assert len(result)==1 and result[0]["team"]=="LV" and result[0]["actual"]==12.75
assert not grade([dict(stat,player_id="00-02",player_display_name="A.J. Back")])[0]
assert not grade([stat,stat])[0]
assert not grade([dict(stat,season=2025)])[0]
assert not grade([dict(stat,game_id="2026_01_DET_MIN")])[0]
assert not grade([dict(stat,position="QB")])[0]
assert not grade([dict(stat,fantasy_points_ppr="nan")])[0]
assert not grade([stat],dict(original,withheld="late_estimate"))[0]
assert not grade([stat],dict(original,team="DEN"))[0]
ctx["games"][(1,"a")]["final"]=False
assert not grade([stat])[0]
ctx["games"][(1,"a")]["final"]=True
other = dict(stat,player_id="00-03",player_display_name="Other Back")
week = [other, dict(other,player_id="00-04",team="SF",opponent_team="LV"), dict(stat,week=2)]
assert not grade(week)[0], "missing sheets must not count as an absence"
sheet = [dict(team=t, snaps=14, source_game_id="2026_01_SF_LV", norm="other", pos="WR")
         for t in ("LV","SF")]
assert not grade(week,snaps={1:{"rows":sheet[:1]}})[0]
assert grade(week,snaps={1:{"rows":sheet}})[0][0]["dnp"]
played = dict(sheet[0],norm="aj back",pos="RB",pfr_player_id="abc")
assert not grade(week,snaps={1:{"rows":sheet+[played]}})[0][0].get("dnp")
`);
});
