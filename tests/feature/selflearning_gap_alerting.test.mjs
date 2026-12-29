import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../..', import.meta.url));
const fixture = `
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timezone
import io, json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from scripts import run_scheduled_collection as C, run_scheduled_outcomes as O
from scripts import run_collection_handoff as H

directory = TemporaryDirectory()
root = Path(directory.name)
summary = root / 'summary.md'
private = 'X' * 40
env = dict(RUNNER_TEMP=directory.name, GITHUB_STEP_SUMMARY=str(summary), GITHUB_OUTPUT=str(root/'output'),
           GITHUB_REPOSITORY='liddar12/NFL2026', GITHUB_REF='refs/heads/main',
           GITHUB_RUN_ID='111', GITHUB_RUN_ATTEMPT='1', NFL_SELFLEARN_COLLECTION_MODE='record',
           PUBLISHER_WORKFLOW='daily-pipeline', PUBLISHER_RUN_ID='123', PUBLISHER_RUN_ATTEMPT='2',
           NFL_SELFLEARN_OUTCOME_MODE='record', OUTCOME_SOURCE_RUN_ID='101', OUTCOME_SOURCE_RUN_ATTEMPT='1')
env.update({H.TOKEN_ENV: private, O.TOKEN: private, 'SELFLEARN_NFL_INGEST_TOKEN': 'Y' * 40})

def check(call, expected, level=None, code=None):
    summary.unlink(missing_ok=True)
    with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as notice:
        result = call()
    assert result == expected
    text = summary.read_text() if summary.exists() else ''
    alerts = notice.getvalue().splitlines()
    assert private not in text + output.getvalue() + notice.getvalue()
    records = [json.loads(line) for line in output.getvalue().splitlines()]
    assert all(row['adoption_approved'] is False for row in records)
    if level:
        assert len(alerts) == 1 and alerts[0].startswith('::' + level + '::SelfLearning')
        assert code in alerts[0] and code in text
    else:
        assert not alerts
    return records, text
`;

function checkPython(source) {
  execFileSync('python3', ['-B', '-'], { cwd, input: fixture + source, stdio: 'pipe' });
}

test('a held original capture fails independently of an idle worker and redacts transport details', () => {
  checkPython(String.raw`
recover = lambda: C.run('recover-published', None, env=env)
error = H.HandoffError('collection_retry_exhausted', operation='finalize_generation', http_status=503)
with patch.object(C, 'publish_original', side_effect=error):
    rows, note = check(recover, 1, 'error', 'collection_phase_held')
    assert rows[0]['phase'] == 'recover-published'
    assert all(value in note for value in ['collection_retry_exhausted', 'finalize_generation', '503'])
with patch.object(C, 'invoke_worker', return_value=('idle', dict(recording_complete=False, publication_verified=False))):
    check(lambda: C.run('observe-publication', 'daily.yml', env=env), 0)
with patch.object(C, 'publish_original', side_effect=OSError(private + '\n::warning::injected')):
    rows, _ = check(recover, 1, 'error', 'collection_phase_held')
    assert rows[0]['reason'] == 'collection_operation_refused'
with patch.object(C, 'publish_original', return_value=dict(state='job_terminal', job_registered=True,
                                                          recording_complete=False, publication_verified=False)):
    check(recover, 1, 'error', 'job_terminal')
`);
});

test('a missing capture is evaluated at the original publisher commit, even after kickoff', () => {
  checkPython(String.raw`
receipt = root/'selflearning-publisher'/'published-data.txt'
receipt.parent.mkdir()
sha = 'a' * 40
receipt.write_text('123 2 ' + sha + '\n')
pool = dict(season=2026, week=6, generated_utc='2026-10-18T12:00:00Z')
game = dict(week=6, status='STATUS_SCHEDULED', kickoff_utc='2026-10-18T17:00Z')
schedule = dict(season=2026, games=[game])
def snapshot(repo, args, *, limit):
    if args == ['cat-file', '-t', sha]:
        return b'commit\n'
    assert args[:2] == ['cat-file', 'blob']
    return json.dumps({sha+':data/leg_pool.json':pool, sha+':data/schedule_full.json':schedule}[args[2]]).encode()
recover = lambda: C.run('recover-published', None, env=env)
missing = H.HandoffError('collection_intent_not_found', operation='read_intent', http_status=404)
with patch.object(H.Client, 'recover', side_effect=missing), patch.object(H, '_git', side_effect=snapshot) as read:
    check(recover, 1, 'error', 'no_original_forecast')
    assert read.call_count == 3
    for games in ([], [dict(game, status='STATUS_FINAL')], [dict(game, week=7)],
                  [dict(game, kickoff_utc=pool['generated_utc'])]):
        schedule['games'] = games
        rows, _ = check(recover, 0)
        assert rows[0]['status'] == 'no_capture_window'
    schedule['games'] = [dict(game, kickoff_utc=None)]
    check(recover, 1, 'error', 'collection_phase_held')
    receipt.write_text('123 2 noop\n')
    read.reset_mock()
    check(recover, 0)
    read.assert_not_called()
with patch.object(H.Client, 'recover', return_value={'intent':{'intent_id':sha}, 'publisher_receipt':None}), \
     patch.object(H.Client, 'publisher', side_effect=missing):
    check(recover, 1, 'error', 'collection_phase_held')
missing = H.HandoffError('collection_intent_not_found', operation='finalize_generation', http_status=404)
with patch.object(H.Client, 'recover', side_effect=missing):
    check(recover, 1, 'error', 'collection_phase_held')
before = lambda: C.run('before-publish', 'daily.yml', env=env)
with patch.object(C.forecast, 'prepare', return_value=dict(ok=False, status='no_eligible_forecasts')), \
     patch.object(C.forecast.capture, 'read_input', side_effect=[pool, dict(schedule, games=[game]), pool, dict(schedule, games=[])]):
    check(before, 0, 'warning', 'no_eligible_forecasts')
    check(before, 0)
`);
});

test('exact outcome recovery warns on zero or partial grades and fails on incomplete evidence', () => {
  checkPython(String.raw`
aid = 'sha256:' + 'a'*64
pointer = dict(version=1, run_id='101', run_attempt='1', application_id=aid, request_id='sha256:'+'b'*64)
folder = root/'selflearning-outcome-pointer'
folder.mkdir()
(folder/'pointer.json').write_text(json.dumps(pointer))
recover = lambda: O.run('recover', env=env)
for status, accepted, withheld, level in [
    ('no_supported_membership',0,0,'warning'), ('partial',3,1,'warning'), ('withheld',0,1,'warning'),
    ('incomplete_membership_changed',0,0,'error'), ('accepted',5,0,None)
]:
    terminal = dict(status=status, application_id=aid, processing_complete=level!='error',
                    complete_success=status=='accepted', counts=dict(accepted_members=accepted, withheld_members=withheld))
    with patch.object(O.application, 'resume_registered', return_value=dict(status='terminal_original', result=terminal)):
        rows, note = check(recover, int(level=='error'), level, status)
        assert rows[0]['status'] == status
        if status == 'no_supported_membership':
            assert 'zero grades' in note.lower() and not rows[0]['complete_success']
with patch.object(O.application, 'resume_registered', side_effect=O.application.ApplicationExportError(private)):
    check(recover, 1, 'error', 'application_protocol_refused')
`);
});

test('no recent games require no network or warnings, but a missing pointer for a final fails', () => {
  checkPython(String.raw`
now = datetime(2026,12,22,tzinfo=timezone.utc)
schedule = dict(season=2026, games=[])
with patch.object(O.handoff.forecast.capture, 'read_input', return_value=schedule), \
     patch.object(O.capture,'capture',side_effect=AssertionError('unexpected capture')), \
     patch.object(O,'datetime') as clock:
    clock.now.return_value = now
    rows, _ = check(lambda: O.run('select',env=dict(env,NFL_SELFLEARN_OUTCOME_AUTOMATIC_GAMES='true')), 0)
    assert rows[0]['verified_empty_games']==rows[0]['selected_games']==0
    rows, note = check(lambda: O.run('prepare',env=env), 0)
    assert 'No recent finals' in note
    check(lambda: O.run('deliver',env=env), 0)
    schedule['games'] = [dict(week=15, status='STATUS_FINAL', kickoff_utc='2026-12-21T17:00Z')]
    check(lambda: O.run('deliver',env=env), 1, 'error', 'outcome_collection_held')
    check(lambda: O.run('deliver-scoped',env=env), 1, 'error', 'outcome_collection_held')
`);
});

function workflow(name) {
  return readFileSync(join(cwd, '.github/workflows/selflearning-' + name + '.yml'), 'utf8');
}

// Execute the exact shell from the workflow with isolated counts and no inherited credentials.
function runStep(block, env) {
  const script = block.split('        run: |\n')[1].split('\n      - name:')[0].replace(/^          /gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'learning-summary-'));
  const path = join(dir, 'summary.md');
  try {
    const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
      cwd, encoding: 'utf8', env: { PATH: process.env.PATH, ...env, GITHUB_STEP_SUMMARY: path },
    });
    return { status: result.status, log: result.stdout + result.stderr, note: readFileSync(path, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the workflow keeps quiet windows green, counts verified gaps and fails closed on unverified games', () => {
  const source = workflow('outcomes');
  assert.match(source, /verified_empty_count: .*steps\.select\.outputs\.verified_empty_count/);
  assert.match(source, /VERIFIED_EMPTY_COUNT: .*needs\.select-scoped-outcomes\.outputs\.verified_empty_count/);
  assert.match(source, /deferred_count: .*steps\.select\.outputs\.deferred_count/);
  assert.match(source, /DEFERRED_COUNT: .*needs\.select-scoped-outcomes\.outputs\.deferred_count/);
  const summary = overrides => runStep(source.split('  summarize-scoped-outcomes:\n')[1], {
    SELECTED_COUNT: '0', FRESH_COUNT: '0', RECOVERY_COUNT: '0', VERIFIED_EMPTY_COUNT: '0', DEFERRED_COUNT: '0',
    RECOVERY_HELD_COUNT: '0', UNVERIFIED_COUNT: '0', SCOPED_RESULT: 'skipped', ...overrides,
  });
  const quiet = summary({});
  assert.equal(quiet.status, 0);
  assert.doesNotMatch(quiet.note + quiet.log, /warning|::error::/i);
  const deferred = summary({ DEFERRED_COUNT: '2' });
  assert.equal(deferred.status, 0);
  assert.match(deferred.note, /Reviewed 2 finals\. Selected 0/);
  assert.match(deferred.note, /Deferred 2 first captures/);
  assert.doesNotMatch(deferred.note + deferred.log, /warning|::error::|::notice::/i);
  const gap = summary({ VERIFIED_EMPTY_COUNT: '31' });
  assert.equal(gap.status, 0);
  assert.match(gap.note, /31 finals.*zero grades/);
  const mixed = { SELECTED_COUNT: '2', RECOVERY_COUNT: '1', FRESH_COUNT: '1', SCOPED_RESULT: 'success' };
  const slate = summary({ ...mixed, VERIFIED_EMPTY_COUNT: '1', DEFERRED_COUNT: '3' });
  assert.equal(slate.status, 0);
  assert.match(slate.note, /Reviewed 6 finals\. Selected 2/);
  for (const counts of [{ RECOVERY_HELD_COUNT: '1' }, { UNVERIFIED_COUNT: '1' },
    { ...mixed, SCOPED_RESULT: 'failure' }, { ...mixed, SCOPED_RESULT: 'skipped' },
    { SCOPED_RESULT: 'failure' }, { SELECTED_COUNT: '1' }, { VERIFIED_EMPTY_COUNT: '49' },
    { ...mixed, DEFERRED_COUNT: '47' }, { DEFERRED_COUNT: '' },
    { VERIFIED_EMPTY_COUNT: '' }, { FRESH_COUNT: 'bad-input' }]) {
    const r = summary(counts);
    assert.equal(r.status, 1);
    assert.match(r.log, /::error::SelfLearning/);
    assert.match(r.note, /\*\*Error\*\*/);
    assert.doesNotMatch(r.log + r.note, /bad-input/);
  }
});

test('a missing publisher receipt cannot be made green by an independent worker', () => {
  const source = workflow('publication-retry');
  const r = runStep(source.split('- name: Report an unavailable publisher receipt')[1], {});
  assert.equal(r.status, 1);
  assert.match(r.log, /::error::.*publisher_receipt_unavailable/);
  assert.match(r.note, /publisher_receipt_unavailable/);
  assert.match(source, /Retry observation after the publisher run\s+if: .* !cancelled\(\)/);
});
