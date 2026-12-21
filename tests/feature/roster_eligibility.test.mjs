import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { availabilityOf, renderAvailChip } from '../../app/availability.js';
import { gateTag, weekValue } from '../../app/views/players.js';

function run(source) {
  execFileSync('python3', ['-c', `
from copy import deepcopy
from scripts import roster_eligibility as re, validate_data as vd, build_weekly as bw
from scripts.models.parlay_builder import playable_this_week
stamp = '2026-12-21T17:00:00Z'
projections = [dict(gsis_id='espn-'+i, name=name, position=pos, team=team)
               for i,name,pos,team in [('4596602','Brashard Smith','RB','KC'),
                                      ('4362921','Tyquan Thornton','WR','KC'),
                                      ('3139477','Patrick Mahomes','QB','KC'),
                                      ('14880','Kirk Cousins','QB','MIN')]]
rows = [dict(espn_id=p["gsis_id"][5:],gsis_id='00-'+str(i),team=p["team"],
             position=p["position"],season='2026',week='15',game_type='REG',
             status='RES' if i<2 else 'ACT') for i,p in enumerate(projections)]
injuries = dict(season=2026,week=15,source_updated_utc=stamp,received_utc=stamp,
    injuries=[dict(team='KC',player='Patrick Mahomes',athlete_id='3139477',status='Active',availability='ACTIVE')])
weekly = dict(season=2026,updated_utc=stamp,
    model=dict(this_week=dict(wk=15,skipped_final_teams=['MIN']),
               injury_source=bw.injury_source_state(injuries,stamp,15)),
    players=[dict(gsis_id=p['gsis_id'],weeks=[dict(wk=15,bye=False,pts=10.0)]) for p in projections])
def apply(data=rows):
    return re.apply(weekly,projections,data,stamp)
def validate(doc=weekly):
    return vd.check_injury_source_eligibility(doc,{'players':projections},injuries)
${source}
`], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });
}

test('Reserve beats an omitted ESPN row in all prop consumers. The score, other teams and other weeks stand', () => {
  run(`
assert apply()==2 and validate()
assert apply(list(reversed(rows)))==2 and validate()
assert [playable_this_week(p,15) for p in weekly['players']]==[False,False,True,True]
for p in weekly['players'][:2]:
    assert p['weeks'][0]['pts']==10 and 'availability' not in p and playable_this_week(p,16)
    assert p['eligibility']['detail']=='reserve'
assert 'espn-14880' not in weekly['model']['roster_source']['records']
for action in ('erase','stale','move','offer'):
    doc = deepcopy(weekly)
    if action=='erase': del doc['players'][0]['eligibility']
    if action=='stale': doc['model']['roster_source']['fetched_utc']='2026-12-20T17:00:00Z'
    if action=='move': doc['model']['roster_source']['week']=16
    if action=='offer': doc['model']['roster_source']['records']['espn-3139477'][0]['status']='DEV'
    try: validate(doc)
    except vd.ValidationError: pass
    else: raise AssertionError(action)
assert apply([dict(r,status="ACT") for r in rows])==0 and validate()
assert all(playable_this_week(p,15) for p in weekly['players'])
`);
});

test('Identity conflict and incomplete evidence refuse only the affected offers. A status cannot follow a name', () => {
  run(`
for changes in (dict(team='MIN'),dict(season=2025),dict(week=16),dict(status='?'),dict(position='WR'),
                dict(status='INA'),dict(status='CUT'),dict(status='DEV'),dict(espn_id='bad')):
    assert apply(rows[:2]+[dict(rows[2],**changes)])==3 and validate()
assert apply(rows+[dict(rows[2],team='MIN')])==3 and validate()
assert apply(rows+[dict(rows[2],espn_id='99',status='RES',full_name="Patrick Mahomes")])==2
assert apply([])==3 and validate()
assert apply(rows[:2]+[dict(rows[2],week=14,status="INA")])==2 and validate()
weekly['players'][0]['this_week']=dict(wk=15,playable=False,reason="inactive")
weekly['players'][1]['weeks'][0]['bye']=True
assert apply()==0 and validate()
assert not playable_this_week(weekly['players'][0],15)
`);
});

test('Players and lineup show reserve without reporting an injury or declaring a starter', () => {
  const gate = { source:'nflverse_roster', week:15, eligible:false, reason:'roster_hold', detail:'reserve' };
  const w = { eligibility:gate, weeks:[{ wk:15, pts:10 }, { wk:16, pts:12 }] };
  const v = availabilityOf(w,15,15);
  assert.equal(v.playable,false);
  assert.match(renderAvailChip(v),/RESERVE/);
  assert.equal(availabilityOf(w,16,15).playable,true);
  const view = weekValue({ proj_points:22 },w,'ppr',15);
  assert.equal(gateTag(view.gate)[0],'RESERVE');
  assert.equal(view.points,10);
  assert.equal(weekValue({ proj_points:22 },w,'ppr',16).gate,null);
});
