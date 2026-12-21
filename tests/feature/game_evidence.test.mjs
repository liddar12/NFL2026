import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const check = code => execFileSync('python3', ['-c', `
from scripts import availability as av, build_predictions as bp, build_weekly as bw
from scripts import promote_signals as ps, build_injury_history as hist
from scripts import build_line_report as lines, validate_data as audit
import json, pathlib, tempfile, inspect
from unittest.mock import patch
now = '2026-12-20T08:00:00Z'
roster = [
    dict(team="MIN", name="Kirk Cousins", rank=1, espn_id="14880", gsis_id="00-1"),
    dict(team="MIN", name="Kyler Murray", rank=2, espn_id="3917315", gsis_id="00-2"),
]
depth = dict(season=2026, teams={"MIN":{"QB": roster}})
row = dict(team="MIN", player="K. Cousins", athlete_id="14880", position="QB", status="Out")
report = dict(season=2026, week=15, received_utc=now, source_updated_utc=now,
              updated_utc=now, injuries=[row], quarantine=[])
${code}
`], { cwd, encoding: 'utf8' });

test('The same fresh report prices games, weekly availability and full team crosswalk', () => {
  check(`
main = inspect.getsource(bp.main)
assert main.index('_availability_inputs(') < main.index('_refresh_game_injuries(') < main.index('qb_out_current(')
assert main.index('qb_out_current(') < main.index('_apply_injury_report(')
feed = dict(received_utc=now, source_updated_utc=now, injuries=[row,dict(
    row, position='TE', player='New alias', athlete_id='17')], quarantine=[])
chart = [dict(dt=now, team="MIN", pos_abb="QB", player_name=p["name"],
              pos_rank=p["rank"], espn_id=p["espn_id"], gsis_id=p["gsis_id"]) for p in roster]
chart += [dict(chart[0], player_name="TE Name", espn_id="17", gsis_id="00-3", pos_abb="TE")]
from scripts.scrape import nflverse
with tempfile.TemporaryDirectory() as temp, patch.object(bp,'DATA',temp), \\
     patch.object(bp,'_utc_now', return_value=now), \\
     patch.object(bp.espn,'fetch_injuries', return_value=feed) as f, \\
     patch.object(nflverse,'fetch_depth_charts_release',return_value=chart) as d:
    path = pathlib.Path(temp) / 'injury_history.json'
    old = {'seasons':{'2026':{'MIN':{'14':[{'id':'earlier'}],'15':[
        dict(id='00-2', status='Out',position='QB',as_of_utc='earlier')]}}}}
    path.write_text(json.dumps(old))
    visible, report, checked, ok, full = bp._availability_inputs(now,15,{})
    assert ok and f.call_count == d.call_count == 1
    assert 'TE' not in visible['teams']['MIN'] and 'TE' in full['teams']['MIN']
    assert bp._refresh_game_injuries(report, full, checked, 15, ok)
    snapshot = path.read_bytes()
    assert bp._refresh_game_injuries(report, full, checked, 15, ok)
    assert snapshot == path.read_bytes()
    teams = json.loads(snapshot)['seasons']['2026']
    assert teams['MIN']['14']==[{'id':'earlier'}]
    assert [r["id"] for r in teams['MIN']['15']]==['00-1','00-3']
    primary, outs = ps.qb_out_current(2026, injury_path=str(path),
                       depth_path=str(path.parent/'depth_chart.json'))
    assert primary['MIN']=='00-1' and outs['MIN',15]=={'00-1'}
    for bad in [dict(report, week=14),dict(report,season=2025),dict(report,source_updated_utc=None),
                dict(report,source_updated_utc='2026-12-19T19:59:59Z')]:
        assert not bp._refresh_game_injuries(bad,full,now,15,True)
    assert not bp._refresh_game_injuries(report, full, now, 15, False)
    assert snapshot == path.read_bytes()
`);
});

test('A chart with ambiguous or missing QB1 cannot promote its first identified backup', () => {
  check(`
assert ps.depth_chart_qb1(depth)=={'MIN':'00-1'}
for chart in [[roster[1]], [dict(roster[0],gsis_id=None),roster[1]],
              [roster[0],dict(roster[1],rank=1)]]:
    with tempfile.TemporaryDirectory() as temp:
        p=pathlib.Path(temp) / 'depth.json'
        p.write_text(json.dumps(dict(teams={'MIN':{'QB':chart}})))
        assert not ps.depth_chart_qb1(json.loads(p.read_text()))
        assert 'MIN' not in ps.qb_out_current(2026, depth_path=str(p))[0]
        assert 'MIN' not in ps.qb_depth_current(2026, depth_path=str(p))[0]
`);
});

test('Depth, weekly validation and line injuries all reject conflicting IDs before fallback', () => {
  check(`
p = dict(gsis_id="espn-999",name="Kirk Cousins",team="MIN",position="QB")
for probe, rank in [(p,None), (dict(p,gsis_id='espn-14880',name='Changed alias'),1),
                    (dict(p,gsis_id='espn-3917315'),2),
                    (dict(p,gsis_id='espn-14880',espn_id='999'),None)]:
    actual = av.match_depth_row(probe,roster)
    assert (actual and actual["rank"]) == rank
    assert audit._depth_rank_audit(probe,[probe],roster) == rank
assert av.match_depth_row(p,[dict(roster[0],espn_id=None)]) is not None
assert not av.match_depth_row(p,[dict(roster[0],espn_id=None),roster[0]])
gates, _ = bw.this_week_gate([p], {}, [], depth, 15, {"MIN":{15:{}}})
assert gates[p['gsis_id']]['reason']=='depth' and gates[p['gsis_id']]['depth'] is None
for eid, pid in [('14880','00-1'),('999',None),('bad',None),(None,'00-1')]:
    feed=dict(report, injuries=[dict(row, player='Kirk Cousins',athlete_id=eid)])
    rows, _, _ = hist.overlay_current_week(feed,depth,15)
    assert rows['MIN']['15'][0]['id']==pid
    idx=lines.index_injuries(feed['injuries'])
    assert lines.starter_code(idx,'MIN',roster[0]) == (av.OUT if pid else None)
    assert lines.starter_code(idx,'DET',roster[0]) is None
assert not hist.overlay_current_week(dict(report,quarantine=[{'athlete_id':'14880'}]),depth,15)[0]
`);
});
