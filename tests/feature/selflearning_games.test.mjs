import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { playoffsCard } from '../../app/views/model.js';
import { renderGameCard } from '../../app/render.js';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const run = code => execFileSync('python3', ['-c', `
from datetime import datetime, timedelta, timezone
from scripts import game_learning as gl
from dataclasses import replace
from unittest.mock import patch
from collections import Counter
import json
${code}
`], { cwd, encoding: 'utf8' });

test('Production scoring imports the exact shared engine files at the canary pin', () => {
  const blobs = {
    '__init__.py': '8eb6e2fc5b8a4ed2c6dbc4ca72a1d0f406d72661',
    'types.py': 'd719b487ab52035f2413f9713f0452be3c9d2d85',
    'scoring/__init__.py': 'fde296fd49da7044c872a75f1261d78c8069b298',
    'scoring/calibration.py': '6a76bea5214fe06be02f1eb11dc7a790658e8a0a',
    'scoring/metrics.py': 'e601838be8f60ae60a639acb2b5fc02d9e1a9a8a',
  };
  for (const [file, oid] of Object.entries(blobs)) {
    const local = 'scripts/vendor/selflearn_core/' + file;
    assert.equal(execFileSync('git', ['hash-object', '--no-filters', local], { cwd, encoding: 'utf8' }).trim(), oid);
    const engine = process.env.SELFLEARNING_CHECKOUT;
    if (engine) assert.deepEqual(readFileSync(cwd + local), readFileSync(
      engine + '/packages/selflearn-core/selflearn_core/' + file));
  }
  const commit = run('print(gl.ENGINE)').trim();
  assert.ok(readFileSync(cwd + '.github/workflows/selflearning-canary.yml', 'utf8').includes('EXPECTED_ENGINE_COMMIT: ' + commit));
});

test('Calibration uses earlier observed outcomes only, and leaves Week 5 and Thursday out of training', () => {
  run(`
start = datetime(2026,9,13,18,tzinfo=timezone.utc)
def example(w,j):
    at = start + timedelta(weeks=w-1)
    return gl.Example(str((w,j)),w,at-timedelta(days=4),at,at+timedelta(hours=5),
                      .35 if j<8 else .65, j in (1,2,3,8,9,10,11,12,13))
examples = [example(w,j) for w in range(1,11) for j in range(16)]
cutoff = example(10,0).locked
base,good = gl.fit(examples,10,cutoff)
assert len(good)==8*16 and all(e.week not in (5,10) for e in good)
late=replace(example(6,7),known=cutoff)
thu=replace(example(7,7),kickoff=example(7,7).kickoff-timedelta(days=3))
assert thu.kickoff.astimezone(gl.CENTRAL).weekday()==3
assert not gl.fit(examples[:48],10,cutoff)[0]
again,filtered=gl.fit(examples+[late,thu],10,cutoff)
assert filtered==good and base.apply(.61)==again.apply(.61)
replay=gl.walk_forward(examples)
moved=gl.walk_forward([replace(e,home_win=not e.home_win) if e.week==10 else e for e in examples])
assert replay and [e["new"] for e in replay]==[e["new"] for e in moved]
assert gl.paired_interval(replay)==gl.paired_interval(replay)
assert gl.summarize(replay)['weeks']==6
assert gl.summarize([r for r in replay if r["week"]==10])["delta_ci95"] is None
stamp=cutoff.isoformat()
games=[dict(game_id=g,status=s,kickoff_utc=t.isoformat(),probs={'home':.61,'away':.39}) for g,s,t in [
    ('future','STATUS_SCHEDULED',start+timedelta(weeks=15)),
    ('closed','STATUS_FINAL',start),('at','STATUS_SCHEDULED',cutoff)]]
original=json.dumps(games)
with patch.object(gl,'history',return_value=examples):
    summary,estimate=gl.analyze('.',2026,games,10,stamp)
assert set(estimate)=={'future'} and estimate['future']['mode']=='comparison_only'
assert summary['status']=='active' and estimate['future']['home']==round(base.apply(.61),6)
assert json.dumps(games)==original
`);
});

test('Replays require the same event, pregame publication and later matching outcome', () => {
  run(`
lock='2026-12-15T07:33:43Z'
kick='2026-12-21T01:20Z'
before,at,known,now=[gl.utc_time(t) for t in (lock,kick,'2026-12-21T05:03:00Z','2026-12-22T12:20Z')]
game=dict(game_id='DET-MIN',home='MIN',away='DET',week=15,model='elo_prior',kickoff_utc=kick,
          probs={'home':.57,'away':.43},_final_points=0)
row=dict(event_id='DET-MIN',event_type='game',model='elo_prior',probs=[.57,.43],
         estimate=False,locked_utc=lock,as_of_utc=lock,kickoff_utc=kick,resolved=False)
def replay(published=before,updates=None,offer=None):
    doc=dict(season=2026,week=15,updated_utc=lock,games=[dict(game,**(offer or {}))])
    resolved=dict(row,actual=1,resolved=True)
    resolved.update(updates or {})
    with patch.object(gl,'_commits',return_value=[(published.timestamp(),'A'),(known.timestamp(),'B')]), \\
         patch.object(gl,'_document',side_effect=[[row],[resolved]]), \\
         patch.object(gl,'_opening_slates',return_value=[doc]):
        return gl.history('.',2026,[game],now)
assert len(replay())==1
assert not replay(published=at)
assert not replay(updates={'actual':0})
assert not replay(updates={'probs':[.52,.48]})
assert not replay(offer={'home':'CHI'})
assert not replay(offer={'kickoff_utc':'2026-12-21T02:20Z'})
`);
});

test('QB context requires a fresh, unique, correctly bound chart and never invents a starter', () => {
  run(`
from scripts.game_roster import quarterback_context
stamp = '2026-12-20T17:00:00Z'
qb = dict(name='Kirk Cousins',espn_id='14880',rank=1)
inj = dict(team='MIN',player='K. Cousins',athlete_id='14880',availability='QUESTIONABLE',status='Questionable')
report = dict(week=15,season=2026,received_utc=stamp,source_updated_utc=stamp,injuries=[inj])
group = dict(snapshot=stamp,QB=[qb,dict(rank=2,espn_id='10',name='Kyler Murray')])
def state(at=stamp, update=None, chart=None):
    doc = dict(season=2026,teams={'MIN':dict(group,**(chart or {}))})
    return quarterback_context(15,2026,doc,dict(report,**(update or {})),at)
assert state()['MIN']['status']=='QUESTIONABLE' and state()['MIN']['name']=='Kirk Cousins'
assert state(update=dict(injuries=[dict(inj,athlete_id="10",player="Kyler Murray")]))['MIN']['status']=='NOT_LISTED'
assert not state('2026-12-21T05:00:00Z')
assert not state(update=dict(week=14))
assert not state(update=dict(injuries=[dict(inj,team='ATL')]))
assert not state(update=dict(quarantine=[dict(inj)]))
assert not state(chart=dict(snapshot='2026-12-13T17:00:00Z'))
assert not state(chart=dict(QB=[qb,dict(qb,espn_id="10")]))
assert not state(chart=dict(QB=[dict(qb,rank=2)]))
`);
});

test('View distinguishes the second estimate from the headline pick and displays validation risk', () => {
  const stamp = '2026-12-20T18:00Z';
  const learning = { mode: 'comparison_only', method: 'selflearn_platt_home_v1',
    base_home: .57, home: .49, as_of_utc: stamp, n_train: 100, last_training_week: 14 };
  const game = { home: 'MIN', away: 'DET', week: 15, kickoff_utc: '2026-12-21T01:20Z',
    probs: { home: .57, away: .43 }, learning, simulation: {
      as_of_utc: stamp, home_probability: .57, sims: 10000, home_wins: 5700, fixed_finals: 200,
      fixed_ties: 1, home_in_win: 5100, home_in_loss: 3600, away_in_win: 4000, away_in_loss: 2700 } };
  const html = patch => renderGameCard({ ...game, learning: { ...learning, ...patch } }, Date.parse(stamp));
  assert.match(html({}), /MIN 57%/);
  assert.match(html({}), /SelfLearning comparison.*DET 51\.0% · MIN 49\.0%/);
  for (const bad of [{ base_home:.58 }, { mode:'active' }, { last_training_week:15 }, { home:2 }]) {
    assert.doesNotMatch(html(bad), /SelfLearning/);
  }
  const model = playoffsCard({ teams: {}, updated_utc:stamp, game_learning:{ ...learning, status:'active',
    validation:{ n:100, weeks:7, base_correct:60, new_correct:64, base_brier:.40, new_brier:.42, delta_ci95:[-.04,.06] } } });
  assert.match(model, /0\.4000 and 0\.4200.*improvement is unproven/);
});
