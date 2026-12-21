import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderGameCard } from '../../app/render.js';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const run = code => execFileSync('python3', ['-c', `
from scripts import simulate_season as sim, build_predictions as bp, validate_data as vd
from copy import deepcopy
import json, random
${code}
`], { cwd, encoding: 'utf8' });

test('Completed games including ties consume zero game draws and change team records exactly once', () => {
  run(`
from unittest.mock import patch
g = dict(home='MIN', away='DET', game_id='one', week=15, status='STATUS_FINAL',
         kickoff_utc='2026-12-21T01:20Z', probs={'home':1,'away':0})
final = dict(g, home_score=24, away_score=27)
for bad in [[], [dict(final,week=14)], [dict(final,home='ARI')], [dict(final,season=2025)],
            [dict(final,kickoff_utc=None)], [dict(final,home_score=True)],
            [dict(final,away_score=None)], [final,final], [dict(final,status='STATUS_IN_PROGRESS')]]:
    try:
        sim.bind_finals([g],bad,2026)
        raise AssertionError(bad)
    except ValueError:
        pass
td = {t:d for d, ts in sim.DIVISIONS.items() for t in ts}
tc = {t:c for c, ts in sim.CONFERENCES.items() for t in ts}
for score, expected in [(24, 0), (27, 0.5), (28, 1)]:
    games = sim.bind_finals([g], [dict(final, home_score=score)], 2026)
    observed = {}
    def rank(teams, wins, h2h, div, conf, rng):
        observed.update(w=wins,h=h2h,d=div,c=conf)
        return teams
    outcomes = {}
    with patch.object(sim,'rank_group',rank):
        sim.simulate_once(games, {}, 0, random.Random(1), td, tc, outcomes)
    assert not outcomes
    for k in ('w','d','c'):
        assert observed[k]['MIN']==expected and observed[k]['DET']==1-expected
    assert observed['h'].get(('MIN','DET'),0)==expected
    assert observed['h'].get(('DET','MIN'),0)==1-expected
assert '_final_points' not in g
`);
});

test('One experiment covers every future kickoff, adds to the playoff totals and leaves odds intact', () => {
  run(`
games, ratings, hfa = sim.load_inputs()
schedule = json.load(open("data/schedule_full.json"))
now = schedule['updated_utc']
wk = json.load(open("data/game_predictions.json"))['week']
original = deepcopy(games)
odds, cases = sim.simulate(games, ratings, hfa, schedule['season'], now, 1000)
assert original == games
assert cases == sim.simulate(games, ratings, hfa, schedule['season'], now, 1000)[1]
assert set(cases)=={g['game_id'] for g in games if g['status']=='STATUS_SCHEDULED'
                   and '_final_points' not in g and sim.utc_time(g['kickoff_utc'])>sim.utc_time(now)}
for g in schedule['games']:
    g.pop("simulation",None)
    g.pop("learning",None)
    g.pop("qb_chart",None)
    if g['game_id'] in cases:
        g["simulation"]=cases[g["game_id"]]
slate = dict(season=schedule["season"],week=wk,updated_utc=now,
             games=bp.week_game_rows(schedule['games'],wk))
vd.validate_against_schema(slate, json.load(open("data/contracts/game_predictions.schema.json")), "slate")
vd.check_game_simulations(schedule,slate,odds)
if cases:
    sample = next(iter(cases.values()))
    assert sample["fixed_finals"]==sum("_final_points" in g for g in games)
    assert sample["fixed_ties"]==sum(g.get("_final_points")==.5 for g in games)
    sample['home_in_win']=sample['home_wins']+1
    try:
        vd.check_game_simulations(schedule,slate,odds)
        raise AssertionError('inconsistent conditional count accepted')
    except vd.ValidationError:
        pass
`);
});

test('Game panels use the correct side, denominator and cutoff, with no fake sample', () => {
  const game = { game_id: 'one', home: 'MIN', away: 'DET', status: 'STATUS_SCHEDULED',
    kickoff_utc: '2026-12-21T01:20Z', probs: { home: 0.6, away: 0.4 },
    simulation: { as_of_utc:'2026-12-20T00:00Z', fixed_finals: 200, fixed_ties: 1,
      home_probability: 0.6, sims: 1000, home_wins: 600, home_in_win: 540, home_in_loss: 200,
      away_in_win: 300, away_in_loss: 60 } };
  const kick = Date.parse(game.kickoff_utc);
  const view = (patch, changes = {}) => renderGameCard({
    ...game, ...patch, simulation: { ...game.simulation, ...changes },
  }, kick - 1);
  assert.match(view({}), /MIN<\/th><td>90\.0%<\/td><td>50\.0%/);
  assert.match(view({}), /DET<\/th><td>75\.0%<\/td><td>10\.0%/);
  for (const html of [renderGameCard(game, kick), view({ status: 'STATUS_FINAL' }),
      view({}, { home_wins: 99 }), view({}, { home_probability: 0.7 }), view({}, { as_of_utc: null })]) {
    assert.doesNotMatch(html, /game-sim/);
  }
  assert.match(view({}, { home_wins: 1000, home_in_loss: 0, away_in_win: 0 }), /No draws/);
});
