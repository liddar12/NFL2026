import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../..', import.meta.url));

test('a held production collection distinguishes read, finalize, and publisher failures', () => {
  execFileSync('python3', ['-B', '-'], { cwd, input: `
from contextlib import redirect_stdout, redirect_stderr
import io
import json
from urllib.error import HTTPError, URLError

from scripts import run_collection_handoff as handoff, run_scheduled_collection as scheduled

PRIVATE = 'do-not-report-source-text'
base = handoff.BASE + '/daily.yml/1234/1'
token = 'X' * 40
cases = [
    ('GET', base, URLError(TimeoutError(PRIVATE)), 'read_intent', 'collection_transport_timeout', None),
    ('POST', base + '/recover', (504, PRIVATE.encode()), 'finalize_generation', 'collection_retry_exhausted', 504),
    ('POST', base + '/publisher', (403, PRIVATE.encode()), 'record_publisher', 'collection_http_refused', 403),
    ('POST', base + '/publication', (409, PRIVATE.encode()), 'enqueue_publication', 'collection_intent_conflict', 409),
]

def render(failure, phase='recover-published'):
    output = io.StringIO()
    with redirect_stdout(output), redirect_stderr(io.StringIO()) as annotations:
        assert scheduled.report_hold(phase, failure) == 1
    raw = output.getvalue()
    notice = annotations.getvalue()
    assert notice.startswith('::error::') and 'collection_phase_held' in notice
    assert len(notice.splitlines()) == 1
    assert all(value not in raw + notice for value in (PRIVATE, token, base))
    return json.loads(raw.splitlines()[-1])

for method, route, value, operation, reason, status in cases:
    calls = []
    def mock_transport(*args):
        calls.append(args[:2])
        if isinstance(value, Exception):
            raise value
        return value
    client = handoff.Client(token, transport=mock_transport, attempts=1)
    try:
        client._exchange(method, route)
    except handoff.HandoffError as failure:
        summary = render(failure)
    else:
        raise AssertionError('a held operation returned success')
    assert calls == [(method, route)]
    assert summary['status'] == 'collection_phase_held' and summary['phase'] == 'recover-published'
    assert summary['operation'] == operation and summary['reason'] == reason and summary.get('http_status') == status
    assert summary['adoption_approved'] is False

assert render(handoff.HandoffError(PRIVATE, operation=[], http_status=True), PRIVATE) == {
    'status': 'collection_phase_held', 'phase': 'unknown', 'reason': 'collection_operation_refused',
    'adoption_approved': False,
}
worker = render(HTTPError('https://' + PRIVATE, 429, PRIVATE, {}, None), 'observe-publication')
assert worker['http_status'] == 429 and worker['reason'] == 'collection_worker_http_refused'
` });
});

test('GitHub summarizes the exact publisher recovery independently of the worker queue', () => {
  execFileSync('python3', ['-B', '-'], { cwd, input: `
from contextlib import redirect_stdout, redirect_stderr
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.error import HTTPError

from scripts import run_collection_handoff as handoff, run_scheduled_collection as scheduled

private = "upstream-private-value"
with TemporaryDirectory() as temporary:
    summary_path = Path(temporary) / "summary.md"
    env = {"GITHUB_STEP_SUMMARY": str(summary_path), "GITHUB_REPOSITORY": "liddar12/NFL2026",
           "GITHUB_REF": "refs/heads/main", "NFL_SELFLEARN_COLLECTION_MODE": "record",
           "GITHUB_RUN_ID": "5678", "GITHUB_RUN_ATTEMPT": "1", "RUNNER_TEMP": temporary,
           "PUBLISHER_RUN_ID": "1234", "PUBLISHER_RUN_ATTEMPT": "2",
           "PUBLISHER_WORKFLOW": "daily-pipeline", handoff.TOKEN_ENV: "X" * 40}
    captured = io.StringIO()
    terminal = {"state": "job_terminal", "recording_complete": True, "job_registered": True,
                "publication_verified": False}
    worker_body = {"version": 1, "kind": "nfl.publication_worker_status.v1",
                   "status": "recording_completed", "recording_complete": True,
                   "publication_verified": True, "accepted_receipts": 3, "rejected_receipts": 1,
                   "unexpected_upstream": private}
    worker = scheduled.worker_status(worker_body)
    with patch.object(scheduled, "publish_original", return_value=terminal) as publish, \\
         patch.object(scheduled, "invoke_worker", return_value=worker) as invoke, \\
         redirect_stdout(captured), redirect_stderr(io.StringIO()) as notices:
        assert scheduled.run("recover-published", None, env=env) == 0
        assert scheduled.run("observe-publication", "daily.yml", env=env) == 0
        assert publish.call_args.args[1] == ("daily.yml", "1234", "2")
        assert invoke.call_count == 1
    lines = [json.loads(line) for line in captured.getvalue().splitlines()]
    assert lines[0]["phase"] == "recover-published" and lines[0]["publication_verified"] is False
    assert lines[1]["phase"] == "observe-publication" and lines[1]["publication_verified"] is True
    assert lines[1]["accepted_receipts"] == 3 and lines[1]["rejected_receipts"] == 1
    original, queue = summary_path.read_text().split("### SelfLearning · Publication worker queue")
    assert "Original publisher attempt" in original and "verified · **no**" in original
    assert "verified · **yes**" in queue and "accepted 3 pool receipts and rejected 1" in queue
    assert "different publisher attempt" in queue
    assert notices.getvalue().count("::warning::") == 2 and private not in notices.getvalue()
    assert "grants no approval" in original and "grants no approval" in queue
    assert private not in captured.getvalue() and private not in summary_path.read_text()

    with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()) as errors:
        assert scheduled.report_hold("recover-published", handoff.HandoffError(
            "collection_http_refused", operation="read_intent", http_status=402), summary_path=summary_path) == 1
        assert scheduled.report_hold("observe-publication", HTTPError(
            "https://example.com", 402, private, {}, None), summary_path=summary_path) == 1
    summary = summary_path.read_text()
    assert summary.count("collection_provider_restricted") == 2
    assert errors.getvalue().count("::error::") == 2 and private not in errors.getvalue()
    assert summary.count("HTTP status · \`402\`") == 2
    with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()) as errors:
        assert scheduled.report("held", phase="observe-publication") == 1
        assert scheduled.report("held_intake_rejected", phase="recover-published") == 1
        assert scheduled.report("held_publisher_mismatch", phase="recover-published") == 1
        assert scheduled.report("held_publisher_unchanged", phase="recover-published") == 0
        assert scheduled.report("held_publisher_noop", phase="recover-published") == 0
        assert scheduled.report("idle", phase="observe-publication") == 0
    assert errors.getvalue().count("::error::") == 3 and "::warning::" not in errors.getvalue()
    assert private not in summary

    for bad in ({**worker_body, "version": True}, {**worker_body, "publication_verified": False},
                {**worker_body, "accepted_receipts": True}, {**worker_body, "status": "idle"}):
        try:
            scheduled.worker_status(bad)
        except handoff.HandoffError:
            pass
        else:
            raise AssertionError("inconsistent worker status accepted")
` });
});
