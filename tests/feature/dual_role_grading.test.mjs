import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = String.raw`
from copy import deepcopy
from scripts.build_bet_facts import scoped_players
from scripts.build_review import direct_leg_grader
from scripts.estimate_facts import resolve_events
from scripts.player_outcomes import context, identity_maps, offensive_rows
from scripts.resolve_estimates import _fixture_ledger
from scripts.resolve_my_cards import grade_prop
from scripts.resolve_parlay_legs import grade_atd, index_stats, index_td, index_snaps

games=[dict(week=1, game_id="a", home="DAL", away="SF", kickoff_utc="2026-09-12T12:00Z"),
       dict(week=1, game_id="b", home="MIN", away="DET", kickoff_utc="2026-09-12T12:00Z")]
roster=[dict(espn_id="2", gsis_id="00-01", pfr_id="Demo", position="WR")]
ctx=context(games, {"a":1, "b":1}, 2026, identity_maps(roster))
ctx["roster_roles"]={"00-01":{"WR"}}
stat=dict(position="CB", player_id="00-01", season=2026, week="1", team="DAL",
          game_id="2026_01_SF_DAL", opponent_team="SF", season_type="REG",
          player_display_name="Some Receiver", rushing_tds="0", receiving_tds="1",
          rushing_yards="0", passing_yards="0", receiving_yards="59", fantasy_points_ppr="15.9")
snap=dict(position="WR", week="1", team="DAL", opponent="SF", pfr_player_id="Demo",
          player="Some Receiver", game_id=stat["game_id"], offense_snaps="9", game_type="REG")
other=dict(snap,team="SF",opponent="DAL",pfr_player_id="Other",player="Away Receiver")
sheet=index_snaps([snap,other])
leg=dict(gsis_id="espn-2", game_id="a", week=1, team="DAL", position="WR", season=2026,
         market="wr_rec_yds", selection="S. Receiver 40+ rec yds", player="Some Receiver", line=39.5)
td_leg=dict(leg,market="anytime_td")
ledger=_fixture_ledger()
ledger["players"]={"espn-2":ledger["players"]["espn-2"]}
history={("espn-2",1): dict(team="DAL",position="WR",name="Some Receiver")}
def estimates(rows,snaps=sheet,c=ctx):
    return resolve_events(ledger, rows, c, history, snaps, {"games":games}, weeks={1})[0]
def grade(rows,snaps=sheet,c=ctx,ref=leg):
    clean=offensive_rows(rows,c,snaps)
    return grade_prop(ref,1,index_stats(clean),snaps,c)
`;
function check(body) {
  execFileSync('python3', ['-c', fixture + body], {cwd:root, encoding:'utf8'});
}

test('a two-way player earns measured yards, touchdowns and PPR in the correct fixture', () => {
  check(`
before=deepcopy((stat, sheet, ctx))
rows=offensive_rows([stat],ctx,sheet)
assert rows[0]["position"]=="WR"
assert before==(stat, sheet, ctx)
for primary in ("CB", "DB", "S", "SAF", "FS", "SS", "LB", "ILB", "OLB", "MLB", "DL", "DT", "DE", "NT", "EDGE"):
    assert grade([dict(stat, position=primary)])==("hit",59,None), primary
assert grade([dict(stat,receiving_yards="3")])==("miss",3,None)
assert grade([dict(stat,receiving_yards="0")])==("miss",0,None)
assert grade_atd(td_leg,1,index_td(rows),sheet,ctx)==("hit", {"tds":1},None)
facts=scoped_players(1,{},[leg,td_leg],index_stats(rows)[1],index_td(rows)[1],sheet[1],ctx)
assert facts["a"]["espn-2"]=={"y":[0,0,59],"td":1}
direct=direct_leg_grader({"a":games[0]}, {"a":1}, [stat], sheet, None, ctx, require_stable_id=True)
assert direct(leg,"a",1)==("hit",59,None)
assert estimates([stat])[0]["actual"]==15.9
assert grade([stat],ref=dict(leg,game_id="b",team="DET"))[0]=="pending"
`);
});

test('two-way role evidence refuses namesakes, missing IDs, conflicting sheets and wrong fixtures', () => {
  check(`
for bad in [dict(snap,offense_snaps=n) for n in ("","nan","-1","1.5","0")]+[
        dict(snap,game_id="2026_01_DET_MIN"),dict(snap,game_id="2025_01_SF_DAL"),
        dict(snap,game_id=""),dict(snap,team="SF",opponent="DAL"),
        dict(snap,pfr_player_id="Other"),dict(snap,position="CB")]:
    sheets=index_snaps([bad,other])
    assert grade([stat],sheets)[0]=="pending",bad
    assert not estimates([stat],sheets)
for sheets in [None,index_snaps([snap,snap,other])]:
    assert grade([stat],sheets)[0]=="pending"
    assert not estimates([stat],sheets)
for rows in [[stat,stat],[stat,dict(stat,position="WR")],[dict(stat,team="SF")],
             [dict(stat,game_id="2026_02_SF_DAL")],[dict(stat,season=2025)]]:
    assert grade(rows)[0]=="pending"
    assert not estimates(rows)
assert grade([stat],ref=dict(leg,gsis_id=""))[0]=="pending"
assert grade([stat],ref=dict(leg,gsis_id="",player="",selection="S. Receiver 40+ rec yds"))[0]=="pending"
for c in [context(games,{},2026,identity_maps(roster)),
          context(games,{"a":1},2026,identity_maps(roster+[dict(roster[0],gsis_id="00-02")]))]:
    assert grade([stat],c=c)[0]=="pending"
    assert not estimates([stat],c=c)
`);
});

test('two-way measurements keep missing values unknown and preserve the defense-only absence rule', () => {
  check(`
for blank in ("","NaN",None):
    assert grade([dict(stat,receiving_yards=blank)])[0]=="pending"
    rows=offensive_rows([dict(stat,receiving_tds=blank)],ctx,sheet)
    assert grade_atd(td_leg,1,index_td(rows),sheet,ctx)[0]=="pending"
rows=[dict(stat,receiving_tds="0",receiving_yards="0",fantasy_points_ppr="0"),
      dict(stat,player_id="00-02",position="WR",player_display_name="Away Receiver",team="SF",opponent_team="DAL")]
defense_only=index_snaps([dict(snap,offense_snaps="0"),other])
assert grade(rows,defense_only)==("void",None,"did_not_play")
assert not estimates(rows,defense_only)
assert not estimates([dict(stat,position="QB")])
assert not estimates([dict(stat,position="RB")])
`);
});

test('a missing or contradictory stat ID cannot turn a visible two-way measurement into a snap-only zero', () => {
  check(`
peer=dict(stat,player_id="00-02",position="WR",player_display_name="Away Receiver",team="SF",opponent_team="DAL")
for pid in ("","00-03"):
    rows=[peer,dict(stat,player_id=pid)]
    assert grade(rows)[0]=="pending"
    assert not estimates(rows)
assert grade([peer,dict(stat,player_display_name="")])==("hit",59,None)
`);
});

test('the MY pipeline grades the archived contract from the captured two-way evidence', () => {
  check(`
import json, tempfile
from pathlib import Path
from unittest.mock import patch
from scripts import resolve_my_cards as my
card=my._card("two-way", "value", [leg,td_leg])
original=deepcopy(card)
with tempfile.TemporaryDirectory() as tmp, \\
     patch.object(my,"load_cards",return_value=[(1,card)]), \\
     patch.object(my,"load_finals",return_value=({"a":1},"fixture")), \\
     patch.object(my,"fetch_csv",return_value=([stat],None)), \\
     patch.object(my,"_snaps",return_value=sheet), \\
     patch("scripts.player_outcomes.load_context",return_value=ctx):
    path=Path(tmp)/"scores.json"
    my.run(season=2026,out_path=path)
    result,=json.loads(path.read_text())["cards"]
assert card==original
assert result["result"]=="hit" and result["card_id"]==card["card_id"]
assert [l["actual"] for l in result["legs"]]==[59,{"tds":1}]
`);
});
