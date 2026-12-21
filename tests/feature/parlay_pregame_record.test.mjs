import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { renderParlaySummary } from '../../app/review.js';

test('pregame comparison pins each kickoff, identities and original price without changing review grades', () => {
  const result = JSON.parse(execFileSync('python3', ['-c', String.raw`
from copy import deepcopy
from unittest.mock import patch
import json
from scripts import pregame_cards as p, build_review as b, validate_data as v
stamp='2026-12-20T17:59:00Z'
first='2026-12-20T18:00:00Z'
later='2026-12-20T21:00:00Z'
games=[dict(game_id='1',week=15,home='AAA',away='BBB',kickoff_utc=first),
       dict(game_id='2',week=15,home='CCC',away='DDD',kickoff_utc=later)]
sched=dict(season=2026,week=15,games=games,updated_utc=stamp)
leg=dict(market='moneyline',selection='AAA ML')
prop=dict(market='wr_rec_yds',selection='A. Moss 40+ rec yds',gsis_id='espn-123',line=39.5)
game=dict(scope='game',game_id='1',parlay_id='1-g1',joint_model_prob=.4,legs=[leg,prop])
week=dict(scope='week',parlay_id='w1',joint_model_prob=.3,legs=[leg,dict(leg,selection='CCC ML')])
slate=dict(season=2026,week=15,updated_utc=stamp,parlays=[game,week])
source=(p.utc_time(stamp),'a'*40,slate,sched,{})
ledger={'legs':[dict(prop,game_id='1',season=2026,week=15)]}
source_copy=deepcopy(source)
def grade(card):
 return b.review_parlay(card,15,{(15,'1','moneyline','AAA ML'):{'hit':True},
   (15,'1','wr_rec_yds',prop['selection']):{'hit':True}},
   games_by_team={'AAA':games[0],'CCC':games[1]})
def run(src=source,now=first,book=ledger,grade=grade):
 return p.record(2026,15,games,now,{'1':src},book,grade,lambda r:False)
r=run()
assert run(now=stamp) is None and source==source_copy
assert r['targets']==2 and len(r['sources'])==2 and r['upcoming_games']==1
assert r['brier_n']==1 and r['brier']==.36 and r['hit']==r['pending']==1
assert run(now=later)['targets']==3 and len(run(now=later)['sources'])==2
assert not run((p.utc_time(first),*source[1:]))['sources']
assert not run((*source[:2],dict(slate,updated_utc=first),*source[3:]))['sources']
assert not run((*source[:2],dict(slate,week=14),*source[3:]))['sources']
assert not run((*source[:3],dict(sched,games=[dict(games[0],away='XYZ'),games[1]]),{}))['sources']
assert not run((*source[:3],dict(sched,games=[dict(games[0],kickoff_utc=later),games[1]]),{}))['sources']
for bad in [dict(prop,gsis_id='espn-9'),dict(prop,line=49.5),dict(prop,game_id='2')]:
 badcard=dict(game,legs=[leg,bad])
 testslate=dict(slate,parlays=[game,dict(badcard,parlay_id='alt',legs=[dict(leg,selection='BBB ML'),bad]),week])
 assert len(run((*source[:2],testslate,*source[3:]))['sources'])==1
assert len(run(book={'legs':ledger['legs']+[dict(ledger['legs'][0],gsis_id='espn-999')]})['sources'])==1
assert len(run((*source[:2],dict(slate,parlays=[week,game,game]),*source[3:]))['sources'])==1
def void(card):
 row=grade(card)
 if row['scope']=='game':
  row['legs'][1]['result']='void'
  row['result']='void'
 return row
z=run(grade=void)
assert z['void']==1 and z['brier'] is None and z['brier_n']==0
def mixed(card):
 row=void(card)
 if row['scope']=='game':
  row['legs'][0]['result']='miss'
  row['result']=b.parlay_result([leg['result'] for leg in row['legs']])
 return row
m=run(grade=mixed)
assert m['miss']==1 and m['void']==0 and m['brier_n']==0 and m['pending']==1
wrongside=dict(game,legs=[dict(leg,side='away'),prop])
assert len(run((*source[:2],dict(slate,parlays=[wrongside,week]),*source[3:]))['sources'])==1
t=int(p.utc_time(stamp).timestamp())
history=[(t-10,'c'*40),(t,'a'*40),(t+60,'b'*40)]
def fetch(root,sha,path):
 assert sha=='a'*40
 return slate if path=='data/parlays.json' else sched
with patch.object(p,'_commits',return_value=history),patch.object(p,'_document',side_effect=fetch):
 assert p.load('.',dict(games=games[:1]))['1'][1]=='a'*40
 history.insert(1,(t,'d'*40))
 assert p.load('.',dict(games=games[:1]))=={}
doc={'weeks':{'15':{'games':games,'pregame':r}},'generated_utc':first}
v.check_pregame_record(doc)
for change in ('after','duplicate','count','denominator','time'):
 d=deepcopy(doc);rec=d['weeks']['15']['pregame'];src=rec['sources'][0]
 if change=='after':src['committed_utc']=first
 if change=='duplicate':rec['sources'].append(src)
 if change=='count':rec['hit']+=1
 if change=='denominator':rec['brier_n']=2
 if change=='time':src['cutoff_utc']=later
 try:v.check_pregame_record(d)
 except v.ValidationError:pass
 else:raise AssertionError(change)
print(json.dumps(r))
`], { encoding: 'utf8' }));
  const summary = { parlays: { n: 95, hit: 25, legs_hit: 174, legs_n: 275 } };
  const html = renderParlaySummary(15, summary, result);
  assert.match(html, /2 pregame cards/);
  assert.match(html, /1 hit · 0 lost · 1 pending/);
  assert.match(html, /Brier 0.3600 on 1 card with/);
  assert.doesNotMatch(html, /25\/95/);
  const partial = renderParlaySummary(15, summary, { ...result, targets: 3 });
  assert.match(partial, /record unavailable/);
  assert.doesNotMatch(partial, /1 hit|25\/95|Brier/);
  assert.match(renderParlaySummary(15, summary), /Review rows including revisions/);
});
