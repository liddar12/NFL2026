import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (code) => execFileSync('python3', ['-c', code], {cwd: root, encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe']});

const fixture = `
import copy, json, tempfile
from pathlib import Path
from unittest.mock import patch
from scripts import build_predictions as bp, build_history as bh, validate_data
from scripts.scrape import espn_history
stamp = '2026-12-21T15:00:00Z'
def row(i, points):
    return dict(gsis_id=f'espn-{i}', name=f'Test {i}', team='DET', position='WR',
                prior_season_points=points, prior_games=17, receptions=42)
pool = [row(i, 150) for i in range(1, 300)] + [row(300, 52), row(301, 50)]
def season(points):
    return dict(pts=points, games=17, receptions=20, targets=30)
history = {2024: {'300': season(20), '301': season(50)}}
last = {str(i): season(888) for i in range(1,302)}
def rank(records):
    return sorted(bp.project_players(records), key=lambda r: (-r['proj_points'], r['gsis_id']))
def snapshot(rows):
    return [(r['gsis_id'],r['proj_points']) for r in rows]
`;

test('a player below 300 retains prior seasons on repeated builds and during a source outage', () => {
  run(fixture + `
# Control: player 300 wins the last slot if the prior display hid his 20-point season.
legacy = copy.deepcopy(pool)
bp._stamp_prior_seasons(legacy, history_doc={'players': {}})
assert snapshot(rank(legacy))[299] == ('espn-300',52.0)
with tempfile.TemporaryDirectory() as folder:
    file = Path(folder)/'player_history.json'
    file.write_text(json.dumps({'players':{}}))
    saved = None
    for refresh in range(4):
        rows = copy.deepcopy(pool)
        rows[-2]['prior_games'] = None
        with patch.object(espn_history,'fetch_history',return_value=history) as older, \\
             patch.object(espn_history,'fetch_season_actuals',return_value=last) as latest:
            full, count = bp._prepare_player_history(rows, stamp, {}, history_path=file)
            assert count == 2
            rated = rank(rows)
            assert snapshot(rated)[299:] == [('espn-301',50.0),('espn-300',41.33)]
            bh.run(rated[:300], rows, stamp, out_path=file, pool_doc=full)
            older.assert_called_once_with()
            latest.assert_called_once_with(2025)
        output = file.read_bytes()
        if saved is not None:
            assert saved == output
        saved = output
    doc = json.loads(saved)
    assert list(doc['players']) == [r['gsis_id'] for r in rated[:300]]
    assert doc['unranked_seasons'] == {'espn-300': [
        {'yr':2024,'pts':20,'games':17}, {'yr':2025,'pts':52,'games':17}]}
    schema = json.loads(Path('data/contracts/player_history.schema.json').read_text())
    validate_data.validate_against_schema(doc, schema, 'history')
    rows = copy.deepcopy(pool)
    rows[-2]['prior_games'] = None
    feeds = {}
    with patch.object(espn_history,'fetch_history',side_effect=OSError('offline')):
        full, count = bp._prepare_player_history(rows, stamp, feeds, history_path=file)
    assert full is None and count == 2 and feeds['espn_history']['status']=='degraded'
    assert file.read_bytes()==saved and snapshot(rank(rows))==snapshot(rated)
`);
});

test('history and backtests follow the final order without mixing in below-cutoff candidates', () => {
  run(fixture + `
doc, _ = bh.build_history_document(pool,pool,stamp,history,last)
final = list(reversed(pool[1:]))
published, summary = bh.for_publication(doc, final)
assert summary['players']==300
assert list(published['players'])==[p['gsis_id'] for p in final]
assert set(published['unranked_seasons'])=={'espn-1'}
assert len(doc['players'])==301
for broken in [final[:50], final[:-1]+[final[0]]]:
    try:
        bh.for_publication(doc, broken)
    except bh.FeedError:
        pass
    else:
        raise AssertionError('accepted missing or duplicated players')
`);
});

test('both projection passes share stadium context, and the history write follows the injury pass', () => {
  const source = readFileSync(new URL('../../scripts/build_predictions.py', import.meta.url), 'utf8');
  const passes = [...source.matchAll(/project_players\(players_in,\s*ctx=player_context,/g)];
  assert.equal(passes.length, 2);
  assert.equal(source.match(/player_context = \{"teams": teams_fixture\}/g)?.length, 1);
  assert.ok(source.indexOf('_prepare_player_history(players_in, now, feeds)') > 0);
  assert.ok(source.indexOf('_prepare_player_history(players_in, now, feeds)') < passes[0].index);
  assert.ok(source.indexOf('build_history.run(projected[:300]') > passes[1].index);
  run(fixture + `
ctx = {"teams": json.loads(Path("data/fixtures/teams.json").read_text())}
first = bp.project_players(pool[:1], ctx=ctx)[0]
pool[0]['injury_status']='ACTIVE'
again = bp.project_players(pool[:1], ctx=ctx)[0]
assert 'indoor_outdoor' in first['signals_used'] and 'indoor_outdoor' in again['signals_used']
assert first['proj_points']==again['proj_points']
`);
});

test('the weekly corpus tries the working stats tag first and retains the older fallback', () => {
  run(`
from unittest.mock import patch
from scripts import build_backtest_weekly_corpus as corpus
with patch.object(corpus,'fetch_text',return_value='ok') as fetch:
    assert corpus.fetch_stats(2025)=='ok'
    fetch.assert_called_once_with(corpus.RELEASE_BASE+'/stats_player/stats_player_week_2025.csv')
with patch.object(corpus,'fetch_text',side_effect=[corpus.CorpusError('down'),'backup']) as fetch:
    assert corpus.fetch_stats(2025)=='backup'
    assert fetch.call_args_list[1].args[0].endswith('/player_stats/stats_player_week_2025.csv')
`);
});

test('both Model panels refresh their measurements without rewriting decisions or forecasts', () => {
  run(`
from scripts import backtest_player as bp, meta_record
import json, tempfile, copy
from pathlib import Path
with tempfile.TemporaryDirectory() as folder:
    path=Path(folder)/'meta.json'
    before=json.loads(Path('data/meta.json').read_text())
    path.write_text(json.dumps(before))
    evidence=json.loads(Path('data/player_backtest.json').read_text())
    gate=dict(evidence['baseline_gate'], measured_utc='2026-12-21T21:00:00Z', pooled_mae_ppg_rule=9.123)
    result=dict(evidence['candidate_2025'], gated_mae=3.456, candidate_mae=4.567,
                band_coverage=0.655, players=222)
    bp._publish_measurements(gate, result, path)
    updated=json.loads(path.read_text())
    pb=updated['projection_baseline']
    assert pb["shipped"]["backtest_2025"]==dict(gated_mae=3.456,candidate_mae=4.567,
                                                band_coverage_after_calibration=0.655)
    assert pb["gate"]["pooled_mae_ppg_rule"]==9.123
    assert pb["gate"]["measured_utc"]==gate["measured_utc"]
    lr=updated["learning_record"]
    assert lr["backtest_2025"]==meta_record.backtest_summary(result)
    assert lr["backtest_2025"]["players"]==222
    expected=copy.deepcopy(before)
    expected["projection_baseline"]["gate"]=pb["gate"]
    expected["projection_baseline"]["shipped"]["backtest_2025"]=pb["shipped"]["backtest_2025"]
    expected["learning_record"]["backtest_2025"]=lr["backtest_2025"]
    assert updated==expected
    bytes1=path.read_bytes()
    bp._publish_measurements(gate,result,path)
    assert path.read_bytes()==bytes1
`);
});
