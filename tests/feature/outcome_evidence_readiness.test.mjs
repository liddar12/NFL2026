import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../..', import.meta.url));

// Exercise the selector with real captured CSV and scoreboard bytes, without a network or a live journal.
const fixture = String.raw`
from contextlib import redirect_stdout, redirect_stderr
from datetime import timedelta
import io, json, runpy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from scripts import run_scheduled_outcomes as O

C = O.capture
f = runpy.run_path('tests/fixtures/week6_outcomes.py')
kickoff = C._instant(f['KICKOFF'])
game = dict(game_id='G1', week=6, kickoff_utc=f['KICKOFF'], status='STATUS_FINAL', home='SEA', away='LAR')
stats = [f['bound_stats_row'](), f['bound_stats_row'](team='LA', opponent_team='SEA')]
snaps = [f['bound_snap_row'](), f['bound_snap_row'](team='LA', opponent='SEA')]

def select(bundle, age=timedelta(hours=6), games=(game,), *, summary=True, saved=None):
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        env = dict(OUTCOME_GITHUB_TOKEN='synthetic', GITHUB_RUN_ID='123', GITHUB_OUTPUT=str(root/'outputs'))
        if summary:
            env['GITHUB_STEP_SUMMARY'] = str(root/'summary')
        schedule = dict(season=2026, games=games)
        candidates = {g['game_id']: [] for g in games}
        def recover(scope, *args):
            return (saved or {}).get(scope['game_id'])
        with patch.object(O.history, 'GitHubHistory'), patch.object(O.history, 'pointer_candidates', return_value=candidates), \
             patch.object(O, 'recoverable_application', side_effect=recover), patch.object(C, 'capture', return_value=bundle), \
             redirect_stdout(io.StringIO()) as log, redirect_stderr(io.StringIO()) as notices:
            assert O.select_scoped(schedule, kickoff + age, env, root) == 0
        out = dict(line.split('=', 1) for line in (root/'outputs').read_text().splitlines())
        out['entries'] = json.loads(out['entries'])
        assert (root/O.SHARED_CAPTURE_DIR).exists() == (out['fresh_count'] != '0')
        records = [json.loads(line) for line in log.getvalue().splitlines()]
        assert all(row['adoption_approved'] is False for row in records)
        assert records[-1]['deferred_games'] == int(out['deferred_count'])
        note = (root/'summary').read_text() if (root/'summary').exists() else ''
        return out, records, notices.getvalue().splitlines(), note
`;

function check(code) {
  execFileSync('python3', ['-B', '-'], { cwd, input: fixture + code, stdio: 'pipe' });
}

test('a first automatic capture waits for both teams in both feeds, then proceeds on the next run', () => {
  check(String.raw`
for stat_rows, snap_rows, missing in [(stats[:1], snaps, ['stats']), (stats, snaps[1:], ['snaps']),
                                      (stats[:1] * 2, snaps[:1] * 2, ['stats', 'snaps'])]:
    bundle = f['bound_bundle'](stats_rows=stat_rows, snap_rows=snap_rows)
    out, records, notices, note = select(bundle)
    assert out['entries'] == [] and out['selected_count'] == out['fresh_count'] == '0'
    assert out['unverified_count'] == out['recovery_held_count'] == out['verified_empty_count'] == '0'
    assert out['deferred_count'] == '1'
    assert records[0]['status'] == 'outcome_evidence_deferred' and records[0]['game_id'] == 'G1'
    assert records[0]['missing_sources'] == missing
    assert len(notices) == 1 and notices[0].startswith('::notice::SelfLearning')
    assert all(word in notices[0] and word in note for word in ['G1', *missing])
    assert '72' in note
out, _, notices, note = select(f['bound_bundle'](stats_rows=stats, snap_rows=snaps))
assert out['entries'] == [dict(mode='fresh', game_id='G1')] and out['deferred_count'] == '0'
assert not notices and not note
`);
});

test('the stats and snaps feeds can use different team aliases and the older recent_team header', () => {
  check(String.raw`
teams = [dict(homeAway=side, score=score, team=dict(abbreviation=team))
         for side, score, team in [('home','24','WSH'), ('away','17','LAR')]]
stat_rows = [f['bound_stats_row'](team=team, opponent_team=opp, game_id='2026_06_LA_WAS')
             for team, opp in [('WAS','LA'), ('LA','WAS')]]
for row in stat_rows:
    row['recent_team'] = row.pop('team')
snap_rows = [f['bound_snap_row'](team=team, opponent=opp, game_id='2026_06_LAR_WSH')
             for team, opp in [('WSH','LAR'), ('LAR','WSH')]]
bundle = f['bundle'](stats_headers=list(stat_rows[0]), stats_rows=stat_rows, snap_headers=f['BOUND_SNAPS_HEADERS'],
                     snap_rows=snap_rows, game_extra={'competitions': [{'competitors': teams}]}, include_roster=True)
out, _, notices, _ = select(bundle, games=[dict(game, home='WAS')])
assert out['entries'] == [dict(mode='fresh', game_id='G1')] and not notices
`);
});

test('other games, weeks and postseason rows cannot fill a missing side of the regular-season fixture', () => {
  check(String.raw`
for extra in [dict(game_id='2026_06_LA_SF', opponent_team='SF'), dict(game_id='2026_06_SEA_LA'),
              dict(game_id='2025_06_LA_SEA'), dict(week='5'), dict(season_type='POST')]:
    rows = [stats[0], dict(stats[1], **extra)]
    out, _, _, _ = select(f['bound_bundle'](stats_rows=rows, snap_rows=snaps))
    assert out['deferred_count'] == '1', extra
for extra in [dict(game_type='WC'), dict(game_id='2026_05_LA_SEA'), dict(opponent='SF'),
              dict(opponent=''), dict(game_id=''), dict(team='unknown')]:
    rows = [snaps[0], dict(snaps[1], **extra)]
    out, _, _, _ = select(f['bound_bundle'](stats_rows=stats, snap_rows=rows))
    assert out['deferred_count'] == '1', extra
`);
});

test('the fallback starts exactly 72 hours after kickoff and still requires a corroborated final', () => {
  check(String.raw`
bundle = f['bound_bundle']()
limit = timedelta(hours=72)
out, _, notices, note = select(bundle, limit - timedelta(seconds=1), summary=False)
assert out['deferred_count'] == '1' and len(notices) == 1 and not note
out, _, notices, note = select(bundle, limit)
assert out['entries'] == [dict(mode='fresh', game_id='G1')] and not notices and not note
out, records, notices, _ = select(f['bound_bundle'](status='STATUS_IN_PROGRESS'), limit)
assert out['entries'] == [] and out['unverified_count'] == '1' and out['deferred_count'] == '0'
assert records[0]['status'] == 'outcome_final_unverified' and not notices
`);
});

test('an explicit manual game can still be prepared when the automatic selector would wait', () => {
  check(String.raw`
with TemporaryDirectory() as tmp:
    env = dict(RUNNER_TEMP=tmp, GITHUB_REPOSITORY='liddar12/NFL2026', GITHUB_REF='refs/heads/main',
               GITHUB_RUN_ID='123', GITHUB_RUN_ATTEMPT='1', GITHUB_EVENT_NAME='workflow_dispatch',
               NFL_SELFLEARN_OUTCOME_MODE='record', OUTCOME_GAME_ID='G1')
    with patch.object(O.handoff.forecast.capture, 'read_input', return_value=dict(season=2026, games=[game])), \
         patch.object(C, 'capture', return_value=f['bound_bundle']()), patch.object(O, 'datetime') as clock, \
         redirect_stdout(io.StringIO()) as log, redirect_stderr(io.StringIO()) as notices:
        clock.now.return_value = kickoff + timedelta(hours=6)
        assert O.run('prepare', env=env) == 0
    assert json.loads(log.getvalue()) == dict(status='prepared', adoption_approved=False)
    assert not notices.getvalue()
    plan = json.loads((Path(tmp)/'selflearning-outcomes'/'plan.json').read_text())
    assert plan['request']['game_scope']['game_id'] == 'G1'
`);
});

test('a mixed slate emits one notice per deferred game and keeps recovery, fresh and unverified games separate', () => {
  check(String.raw`
games = [game, dict(game, game_id='G2', home='WAS', away='DAL'), dict(game, game_id='G3', home='GB', away='MIN'),
         dict(game, game_id='G4', home='PIT', away='BAL'), dict(game, game_id='G5', home='DEN', away='KC')]
saved = dict(mode='resume', game_id='G4', application_id='saved')
bundle = f['bound_bundle'](stats_rows=stats, snap_rows=snaps)
verified = [dict(g, final=True) for g in games[:3]]
with patch.object(C, 'scoreboard_rows', return_value=verified), patch.object(C, 'csv_rows', wraps=C.csv_rows) as read:
    out, records, notices, note = select(bundle, games=games, saved={'G4': saved})
    assert read.call_count == 2
assert out['entries'] == [saved, dict(mode='fresh', game_id='G1')]
assert out['fresh_count'] == out['recovery_count'] == out['unverified_count'] == '1'
assert out['deferred_count'] == '2' and out['recovery_held_count'] == '0'
assert len(notices) == 2 and all(line.startswith('::notice::') for line in notices)
for gid in ('G2', 'G3'):
    assert sum(gid in line for line in notices) == 1 and gid in note
assert {r['game_id'] for r in records if r['status'] == 'outcome_evidence_deferred'} == {'G2','G3'}
`);
});
