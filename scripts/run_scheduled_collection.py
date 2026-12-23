#!/usr/bin/env python3
"""Opt-in forecast recording at the data publisher boundary."""
import argparse
import json
import os
from pathlib import Path
import sys
from urllib import error, request

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import learning_alerts as alerts, run_collection_handoff as handoff, run_forecast_delivery as forecast

PHASES = frozenset({"before-publish", "recover-published", "observe-publication"})
HANDOFF_REASONS = frozenset({"invalid_collection_scope", "invalid_collection_clock", "invalid_collection_token",
    "collection_requires_separate_tokens", "collection_publisher_parent_unavailable", "collection_protocol_refused",
    "collection_transport_timeout", "collection_transport_exhausted", "collection_transport_refused",
    "collection_redirect_refused", "collection_intent_not_found", "collection_intent_conflict",
    "collection_http_refused", "collection_retry_exhausted", "collection_original_plan_changed",
    "collection_original_forecast_objects_unavailable"})


SUMMARY_PHASES = {
    "before-publish": "Pregame capture",
    "recover-published": "Original publisher attempt",
    "observe-publication": "Publication worker queue",
}

# Do not echo undocumented service states, payloads or exception text.
BENIGN_HOLDS = {"held_publisher_noop", "held_publisher_unchanged"}
KNOWN_STATES = BENIGN_HOLDS | {
    "disabled", "outside_collection_scope", "no_capture_window", "no_eligible_forecasts",
    "no_original_forecast", "awaiting_objects", "ready_to_finalize", "awaiting_publisher",
    "publication_ready", "awaiting_publication", "prepared", "registered", "job_terminal",
    "recording_completed", "idle", "pending", "held", "held_declaration_changed",
    "held_late", "held_invalid_generation", "held_intake_rejected", "held_publisher_mismatch",
    "collection_phase_held",
}


def emit(detail, summary_path, *, message=None, failed=False, phase=None):
    print(json.dumps(detail))
    phase = phase or detail.get("phase")
    label = SUMMARY_PHASES.get(phase, "Collection")
    lines = [f"The reported status is `{detail['status']}`."]
    if message:
        code = " · ".join(str(detail[k]) for k in ("status", "reason", "operation", "http_status") if k in detail)
        alerts.annotate("error" if failed else "warning", f"{label} · {code}. {message}")
        lines.append(f"**{'Error' if failed else 'Warning'}** — {message}")
    for key, caption in (("reason", "Reason"), ("operation", "Operation"), ("http_status", "HTTP status")):
        if key in detail:
            lines.append(f"{caption} · `{detail[key]}`")
    if "recording_complete" in detail:
        lines.append(f"Recording complete · **{'yes' if detail['recording_complete'] else 'no'}**")
        lines.append(f"Public pool receipts verified · **{'yes' if detail['publication_verified'] else 'no'}**")
    if "accepted_receipts" in detail:
        lines.append(f"The worker accepted {detail['accepted_receipts']} pool receipts "
                     f"and rejected {detail['rejected_receipts']}.")
    if phase == 'observe-publication':
        lines.append("The worker may be processing a different publisher attempt. Check the original attempt above.")
    lines.append("This phase grants no approval to train or adopt a correction.")
    alerts.summary(summary_path, label, lines)
    return int(failed)


def report(status, *, phase=None, summary_path=None, metrics=None):
    if type(status) is not str or status not in KNOWN_STATES:
        return report_hold(phase, handoff.HandoffError("collection_protocol_refused"), summary_path=summary_path)
    detail = {"status": status, "adoption_approved": False}
    if phase in ("recover-published", "observe-publication"):
        detail["phase"] = phase
    if metrics:
        for key in ("recording_complete", "publication_verified"):
            handoff.need(type(metrics[key]) is bool)
            detail[key] = metrics[key]
        if "accepted_receipts" in metrics or "rejected_receipts" in metrics:
            for key in ("accepted_receipts", "rejected_receipts"):
                handoff.need(type(metrics[key]) is int and metrics[key] >= 0)
                detail[key] = metrics[key]

    message, failed = None, False
    if status == "collection_phase_held" or status == "held" or (
            status.startswith("held_") and status not in BENIGN_HOLDS):
        message, failed = "Recording is on hold. Check this attempt before retrying.", True
    elif status == "job_terminal" and not detail.get("recording_complete"):
        message, failed = "The publication job ended without completing the recording.", True
    elif status in {"no_eligible_forecasts", "no_original_forecast"}:
        message = "A game was scheduled but no forecast was recorded. Check the pregame forecast step."
        failed = status == "no_original_forecast"
    elif status in {"awaiting_objects", "pending"} or (
            phase == "recover-published" and status in {"ready_to_finalize", "awaiting_publisher",
                                                       "publication_ready", "awaiting_publication", "prepared"}):
        message = "Recording is incomplete. Check the original attempt and the next worker result."
    elif detail.get("recording_complete") and not detail["publication_verified"]:
        message = "Recording finished without any verified public receipts."
    elif detail.get("rejected_receipts", 0):
        message = f"The worker rejected {detail['rejected_receipts']} receipts. Check publication coverage."
    return emit(detail, summary_path, message=message, failed=failed, phase=phase)


def report_hold(phase, failure, *, summary_path=None):
    known_phase = phase if type(phase) is str and phase in PHASES else "unknown"
    detail = {"status": "collection_phase_held", "phase": known_phase,
              "reason": "collection_operation_refused", "adoption_approved": False}
    if isinstance(failure, handoff.HandoffError):
        if str(failure) in HANDOFF_REASONS:
            detail["reason"] = str(failure)
        if type(failure.operation) is str and failure.operation in handoff.TRANSPORT_OPERATIONS:
            detail["operation"] = failure.operation
        status = failure.http_status
        if status == 402 and "operation" in detail:
            detail["reason"] = "collection_provider_restricted"
    elif isinstance(failure, forecast.DeliveryError) and str(failure) in forecast.SAFE_REASONS:
        detail["reason"] = str(failure)
        status = None
    elif isinstance(failure, error.HTTPError):
        status = failure.code
        detail["reason"] = ("collection_provider_restricted" if status == 402
                            else "collection_worker_http_refused")
    else:
        status = None
    if type(status) is int and 300 <= status < 600:
        detail["http_status"] = status
    return emit(detail, summary_path, failed=True,
                message="Capture or verification failed. Check the original publisher attempt before retrying.")


def invoke_worker(token):
    handoff.token_valid(token)
    export = handoff.export
    url = handoff.ORIGIN + "/api/v1/nfl/publication-worker"
    opener = request.build_opener(request.ProxyHandler({}), export._NoRedirect())
    call = request.Request(url, method="POST", data=b'{"version":1}',
                           headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    with opener.open(call, timeout=25) as response:
        handoff.need(response.status == 200 and response.geturl() == url)
        raw = response.read(65537)
    handoff.need(len(raw) <= 65536)
    state = export._json(raw)
    return worker_status(state)


def worker_status(state):
    handoff.need(type(state) is dict and type(state["version"]) is int and state["version"] == 1
                 and state["kind"] == "nfl.publication_worker_status.v1")
    status = state["status"]
    handoff.need(type(status) is str and status in {"recording_completed", "idle", "pending", "held"})
    completed, verified = state["recording_complete"], state["publication_verified"]
    handoff.need(completed is (status == "recording_completed") and type(verified) is bool)
    metrics = {"recording_complete": completed, "publication_verified": verified}
    if completed:
        accepted, rejected = state["accepted_receipts"], state["rejected_receipts"]
        handoff.need(type(accepted) is int and accepted >= 0
                     and type(rejected) is int and rejected >= 0 and verified is (accepted > 0))
        metrics.update(accepted_receipts=accepted, rejected_receipts=rejected)
    else:
        handoff.need(verified is False)
    return status, metrics


def publish_original(client, key, receipt_path, *, expected=None, checkout=ROOT):
    # Refuse the local receipt before writes if it belongs to another attempt.
    commit = handoff.queue.publisher_commit(receipt_path, key[1], key[2])
    try:
        original = client.recover(*key, expected=expected)
    except handoff.HandoffError as error:
        # Only the initial lookup can legitimately find no intent. A later 404
        # means a known intent disappeared or another operation failed.
        if (expected is None and str(error) == "collection_intent_not_found"
                and error.operation == "read_intent" and error.http_status == 404):
            return {"state": _missing_original(checkout, commit)}
        raise
    identity = original["intent"]["intent_id"]
    recorded = original if original["publisher_receipt"] is not None else client.publisher(
        *key, receipt_path, checkout=checkout)
    if original["publisher_receipt"] is not None:
        receipt = handoff.publisher_request(original["intent"], receipt_path, checkout)
        handoff.need(handoff.publisher_record(original["intent"], receipt)["receipt_id"]
                     == original["publisher_receipt"]["receipt_id"])
    if recorded["publication_ready"]:
        return client.publication(*key, expected=identity, enqueue=True)
    return recorded


def _capture_expected(pool, schedule):
    """Use the pool's own week and clock. A late retry must not erase an earlier gap."""
    handoff.need(type(pool.get("week")) is int and 1 <= pool["week"] <= 18
                 and type(pool.get("season")) is int and schedule["season"] == pool["season"]
                 and type(schedule["games"]) is list)
    generated = handoff.clock(pool["generated_utc"])
    for game in schedule["games"]:
        if game["week"] != pool["week"] or game["status"] != "STATUS_SCHEDULED":
            continue
        if game.get("kickoff_tbd") is True:
            continue
        if handoff.clock(handoff.schedule_stamp(game["kickoff_utc"])) > generated:
            return True
    return False


def _missing_original(checkout, commit):
    if commit == "noop":
        return "held_publisher_noop"

    # Only read the validated publisher commit. No live feed or replacement capture.
    handoff.need(handoff._git(checkout, ["cat-file", "-t", commit], limit=32) == b"commit\n")

    def snapshot(name):
        raw = handoff._git(checkout, ["cat-file", "blob", f"{commit}:data/{name}.json"],
                           limit=forecast.capture.MAX_INPUT_BYTES)
        return handoff.export._json(raw)

    expected = _capture_expected(snapshot("leg_pool"), snapshot("schedule_full"))
    return "no_original_forecast" if expected else "no_capture_window"


def recover_published_run(env, temp):
    report_options = {"phase": "recover-published", "summary_path": env.get("GITHUB_STEP_SUMMARY")}
    workflow = {"daily-pipeline": "daily.yml", "gameday": "gameday.yml"}[env["PUBLISHER_WORKFLOW"]]
    key = handoff.scope(workflow, env["PUBLISHER_RUN_ID"], env["PUBLISHER_RUN_ATTEMPT"])
    client = handoff.Client(env.get(handoff.TOKEN_ENV), attempts=1)
    receipt = temp / "selflearning-publisher" / "published-data.txt"
    result = publish_original(client, key, receipt, checkout=ROOT)
    if result["state"] == "awaiting_objects":
        # This runner receives the publisher receipt alone. Upload requires the
        # sender's original forecast objects.
        raise handoff.HandoffError("collection_original_forecast_objects_unavailable")
    metrics = None
    if "job_registered" in result:
        metrics = {key: result[key] for key in ("recording_complete", "publication_verified")}
    return report(result["state"], metrics=metrics, **report_options)


def run(phase, workflow, *, env=os.environ):
    if env.get("NFL_SELFLEARN_COLLECTION_MODE") != "record":
        return report("disabled")
    if env.get("GITHUB_REPOSITORY", "").lower() != handoff.REPOSITORY or env.get("GITHUB_REF") != "refs/heads/main":
        return report("outside_collection_scope")

    try:
        if phase == "recover-published":
            forecast.capture.disabled_config()
            return recover_published_run(env, Path(env["RUNNER_TEMP"]).resolve(strict=True))
        key = handoff.scope(workflow, env["GITHUB_RUN_ID"], env["GITHUB_RUN_ATTEMPT"])
        if phase == "observe-publication":
            forecast.capture.disabled_config()
            status, metrics = invoke_worker(env.get("SELFLEARN_NFL_PUBLICATION_WORKER_TOKEN"))
            return report(status, phase=phase, metrics=metrics, summary_path=env.get("GITHUB_STEP_SUMMARY"))
        temp = Path(env["RUNNER_TEMP"]).resolve(strict=True)
        workspace = temp / "selflearning-forecast"
        forecast.capture.disabled_config()
        if phase == "before-publish":
            client_token = env.get(handoff.TOKEN_ENV)
            ingest_token = env.get("SELFLEARN_NFL_INGEST_TOKEN")
            handoff.token_valid(client_token)
            handoff.token_valid(ingest_token)
            handoff.need(client_token != ingest_token)
            prepared = forecast.prepare(ROOT / "data", workspace, execute=True)
            if not prepared["ok"]:
                handoff.need(prepared["status"] == "no_eligible_forecasts")
                expected = _capture_expected(forecast.capture.read_input(ROOT / "data/leg_pool.json"),
                                             forecast.capture.read_input(ROOT / "data/schedule_full.json"))
                return report("no_eligible_forecasts" if expected else "no_capture_window",
                              phase=phase, summary_path=env.get("GITHUB_STEP_SUMMARY"))
            client = handoff.Client(client_token, attempts=1)
            state = client.send(workspace, *key, ingest_token)
        else:
            raise ValueError("invalid phase")
        return report(state["state"], phase=phase, summary_path=env.get("GITHUB_STEP_SUMMARY"))
    except Exception as failure:
        return report_hold(phase, failure, summary_path=env.get("GITHUB_STEP_SUMMARY"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=sorted(PHASES))
    parser.add_argument("workflow", choices=sorted(handoff.WORKFLOWS), nargs="?")
    args = parser.parse_args()
    if (args.workflow is None) != (args.phase == "recover-published"):
        parser.error("supply the workflow only for inline phases")
    return run(args.phase, args.workflow)


if __name__ == "__main__":
    raise SystemExit(main())
